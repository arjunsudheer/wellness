import {execFile, spawn} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {createNoopLogger, type TimeboxLogger} from './logger.js';
import type {
	Result,
	Workflow,
	WorkflowAction,
	WorkflowStore,
} from './workflow-store.js';

export const WORKFLOW_STOPPED_MESSAGE = 'Workflow stopped by user.';

export type RunnerStatus = {
	workflow: string;
	remainingSeconds: number;
	alertsEnabled: boolean;
	running: boolean;
};

export type WorkflowRunnerOptions = {
	onEvent?: (message: string) => void;
	onQuit?: () => void;
	logger?: TimeboxLogger;
	tickMilliseconds?: number;
	now?: () => number;
	platform?: NodeJS.Platform;
	isWsl?: boolean;
	executeAction?: (action: WorkflowAction) => Promise<Result<void>>;
	speak?: (message: string) => void;
	wslPathConverter?: (filePath: string) => Promise<Result<string>>;
	spawnDetached?: (
		command: string,
		arguments_: string[],
	) => Promise<Result<void>>;
};

const WINDOWS_PATH_PATTERN = /^(?:[a-z]:[\/\\]|\\\\)/iv;

/**
 Detects whether the current process is running inside Windows Subsystem for Linux.
 @param environment Environment variables to inspect.
 @param release Kernel release string to inspect when WSL env vars are absent.
 @returns `true` when WSL indicators are present.
 */
export function isWslEnvironment(
	environment: NodeJS.ProcessEnv = process.env,
	release: string = os.release(),
): boolean {
	return (
		(environment['WSL_DISTRO_NAME'] ?? '') !== '' ||
		(environment['WSL_INTEROP'] ?? '') !== '' ||
		/microsoft|wsl/iv.test(release)
	);
}

/**
Expands a leading `~/` to the current user's home directory.
*/
function expandHomePath(filePath: string): string {
	return filePath.startsWith('~/')
		? path.join(os.homedir(), filePath.slice(2))
		: filePath;
}

/**
Quotes a string as a literal PowerShell single-quoted argument.
*/
function quotePowerShellArgument(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

/**
Converts a WSL/Linux file path to a Windows path using `wslpath -w`.
*/
async function convertToWindowsPath(filePath: string): Promise<Result<string>> {
	const resolved = path.resolve(expandHomePath(filePath));
	return new Promise(resolve => {
		execFile('wslpath', ['-w', resolved], (error, stdout, stderr) => {
			if (error) {
				const trimmedStderr = stderr.trim();
				const detail = trimmedStderr === '' ? error.message : trimmedStderr;
				resolve({
					ok: false,
					message: `Could not convert WSL path '${filePath}': ${detail}`,
				});
				return;
			}

			const converted = stdout.trim();
			resolve(
				converted === ''
					? {
							ok: false,
							message: `Could not convert WSL path '${filePath}': wslpath returned an empty path.`,
						}
					: {ok: true, value: converted},
			);
		});
	});
}

/**
Starts a detached operating-system process.
*/
async function defaultSpawnDetached(
	command: string,
	arguments_: string[],
): Promise<Result<void>> {
	return new Promise(resolve => {
		let child;
		try {
			child = spawn(command, arguments_, {
				stdio: 'ignore',
				detached: true,
				windowsHide: true,
			});
		} catch (error) {
			resolve({
				ok: false,
				message: error instanceof Error ? error.message : String(error),
			});
			return;
		}

		child.once('error', error => {
			resolve({ok: false, message: error.message});
		});
		child.once('spawn', () => {
			child.unref();
			resolve({ok: true, value: undefined});
		});
	});
}

/**
 Maps an open action to its OS command without launching it.
 @param action Action to map.
 @param platform Target OS platform.
 @param isWsl Whether running under WSL.
 @returns Executable name and its argument list.
 */
export function commandForAction(
	action: WorkflowAction,
	platform: NodeJS.Platform = process.platform,
	isWsl: boolean = platform === 'linux' && isWslEnvironment(),
): [string, string[]] {
	if (platform === 'linux' && isWsl) {
		const target =
			action.type === 'open_app'
				? action.app
				: action.type === 'open_url'
					? action.url
					: action.path;
		return [
			'powershell.exe',
			[
				'-NoProfile',
				'-NonInteractive',
				'-Command',
				`Start-Process -FilePath ${quotePowerShellArgument(target)}`,
			],
		];
	}

	if (action.type === 'open_app') {
		return platform === 'darwin'
			? ['open', ['-a', action.app]]
			: [action.app, []];
	}

	const target = action.type === 'open_url' ? action.url : action.path;
	if (platform === 'darwin') {
		return ['open', [target]];
	}

	if (platform === 'win32') {
		return ['explorer.exe', [target]];
	}

	return ['xdg-open', [target]];
}

/**
 Maps an audible alert message to candidate platform text-to-speech commands.
 @param message Spoken alert text.
 @param platform Platform override; omit to auto-detect platform and WSL.
 @param isWsl WSL override; defaults to auto-detect only when `platform` is omitted.
 @returns Ordered list of `[command, args]` candidates to try.
 */
export function speechCommandsForMessage(
	message: string,
	platform?: NodeJS.Platform,
	isWsl?: boolean,
): Array<[string, string[]]> {
	const resolvedPlatform = platform ?? process.platform;
	const resolvedWsl =
		resolvedPlatform === 'linux' &&
		(isWsl ?? (platform === undefined && isWslEnvironment()));
	if (resolvedWsl || resolvedPlatform === 'win32') {
		return [
			[
				'powershell.exe',
				[
					'-NoProfile',
					'-NonInteractive',
					'-Command',
					`Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).Speak(${quotePowerShellArgument(message)})`,
				],
			],
		];
	}

	if (resolvedPlatform === 'darwin') {
		return [['say', [message]]];
	}

	return [
		['spd-say', [message]],
		['espeak-ng', [message]],
		['espeak', [message]],
	];
}

/**
Speaks an alert message asynchronously using the platform text-to-speech command.
*/
async function speakMessage(
	message: string,
	platform?: NodeJS.Platform,
	isWsl?: boolean,
	spawnDetached: (
		command: string,
		arguments_: string[],
	) => Promise<Result<void>> = defaultSpawnDetached,
): Promise<Result<void>> {
	const commands = speechCommandsForMessage(message, platform, isWsl);
	let lastFailure: Result<void> = {
		ok: false,
		message: 'No speech command available.',
	};
	for (const [command, arguments_] of commands) {
		// eslint-disable-next-line no-await-in-loop -- Fallback speech commands run only if the previous one fails to spawn.
		const result = await spawnDetached(command, arguments_);
		if (result.ok) {
			return result;
		}

		lastFailure = result;
	}

	return lastFailure;
}

/**
Runs workflows, opens configured apps/URLs/files, manages the countdown timer and alerts,
and handles clean shutdown for `quit`.
*/
export class WorkflowRunner {
	private readonly store: WorkflowStore;
	private readonly logger: TimeboxLogger;
	private onEvent?: ((message: string) => void) | undefined;
	private onQuit?: (() => void) | undefined;
	private readonly tickMilliseconds: number;
	private readonly now: () => number;
	private readonly platform: NodeJS.Platform;
	private readonly wsl: boolean;
	private readonly wslPathConverter: (
		filePath: string,
	) => Promise<Result<string>>;

	private readonly spawnDetached: (
		command: string,
		arguments_: string[],
	) => Promise<Result<void>>;

	private readonly executeActionOverride?:
		((action: WorkflowAction) => Promise<Result<void>>) | undefined;

	private readonly speak: (message: string) => void;

	private state: 'idle' | 'launching' | 'running' = 'idle';
	private activeWorkflow = '';
	private endTime = 0;
	private alertsEnabled = true;
	private interval?: ReturnType<typeof setInterval> | undefined;
	private lastRemainingSeconds = 0;
	private readonly crossedThresholds = new Set<number>();
	private stopRequested = false;

	/**
	 Creates a workflow runner bound to the given store.
	 @param store Workflow store used to validate and mark workflows as run.
	 @param options Optional event/quit callbacks, platform overrides, and test doubles.
	 */
	constructor(store: WorkflowStore, options: WorkflowRunnerOptions = {}) {
		this.store = store;
		this.logger = options.logger ?? createNoopLogger();
		this.onEvent = options.onEvent;
		this.onQuit = options.onQuit;
		this.tickMilliseconds = options.tickMilliseconds ?? 1000;
		this.now = options.now ?? Date.now;
		this.platform = options.platform ?? process.platform;
		this.wsl =
			this.platform === 'linux' &&
			(options.isWsl ?? (options.platform === undefined && isWslEnvironment()));
		this.wslPathConverter = options.wslPathConverter ?? convertToWindowsPath;
		this.spawnDetached = options.spawnDetached ?? defaultSpawnDetached;
		this.executeActionOverride = options.executeAction;
		this.speak =
			options.speak ??
			(message => {
				void speakMessage(
					message,
					options.platform,
					options.isWsl,
					this.spawnDetached,
				).then(result => {
					if (!result.ok) {
						this.logger.error('backend', 'runner.speak.failed', {
							error: result.message,
						});
					}
				});
			});
	}

	/**
	Executes workflow open actions sequentially and starts the countdown unless stopped mid-launch.
	*/
	private async launchAndStartTimer(workflow: Workflow): Promise<void> {
		const actions: WorkflowAction[] = [
			...workflow.apps.map(app => ({type: 'open_app', app}) as const),
			...workflow.web_urls.map(url => ({type: 'open_url', url}) as const),
			...workflow.files.map(
				filePath => ({type: 'open_file', path: filePath}) as const,
			),
		];

		for (const action of actions) {
			if (this.stopRequested) {
				return;
			}

			// eslint-disable-next-line no-await-in-loop -- Actions must execute sequentially in order.
			const result = await this.executeAction(action);
			if (this.stopRequested) {
				return;
			}

			if (!result.ok) {
				this.logger.error('backend', 'runner.action.failed', {
					workflow: workflow.name,
					type: action.type,
					error: result.message,
				});
				this.resetState();
				this.onEvent?.(result.message);
				return;
			}

			this.logger.info('backend', 'runner.action', {
				workflow: workflow.name,
				type: action.type,
				target:
					action.type === 'open_app'
						? action.app
						: action.type === 'open_url'
							? action.url
							: action.path,
			});
		}

		if (this.stopRequested) {
			return;
		}

		this.state = 'running';
		const durationMilliseconds = workflow.duration_minutes * 60_000;
		this.endTime = this.now() + durationMilliseconds;
		this.lastRemainingSeconds = workflow.duration_minutes * 60;
		this.interval = setInterval(() => {
			this.tick(workflow.name);
		}, this.tickMilliseconds);
		this.logger.info('backend', 'runner.timer_started', {
			workflow: workflow.name,
			durationMinutes: workflow.duration_minutes,
		});
	}

	/**
	Resolves path differences (home expansion / WSL conversion) and launches one workflow action.
	*/
	private async executeAction(action: WorkflowAction): Promise<Result<void>> {
		if (this.executeActionOverride) {
			return this.executeActionOverride(action);
		}

		let resolvedAction = action;
		if (action.type === 'open_file') {
			if (this.wsl && !WINDOWS_PATH_PATTERN.test(action.path)) {
				const converted = await this.wslPathConverter(action.path);
				if (!converted.ok) {
					return converted;
				}

				resolvedAction = {type: 'open_file', path: converted.value};
			} else if (!this.wsl) {
				resolvedAction = {type: 'open_file', path: expandHomePath(action.path)};
			}
		}

		const [command, arguments_] = commandForAction(
			resolvedAction,
			this.platform,
			this.wsl,
		);
		return this.spawnDetached(command, arguments_);
	}

	/**
	Checks 5-minute, 1-minute, and completion thresholds on each interval tick.
	*/
	private tick(workflowName: string): void {
		if (this.state !== 'running') {
			return;
		}

		const {remainingSeconds} = this.getStatus();
		if (remainingSeconds <= 0) {
			const shouldSpeak = this.alertsEnabled;
			this.resetState();
			this.logger.info('backend', 'runner.finished', {
				workflow: workflowName,
				alertsEnabled: shouldSpeak,
			});
			if (shouldSpeak) {
				this.speak(`Timer finished for ${workflowName}.`);
			}

			this.onEvent?.(`Timer finished for ${workflowName}.`);
			return;
		}

		// Check the lowest threshold first so a delayed tick (e.g. after sleep) emits only the most urgent reminder.
		for (const threshold of [60, 300]) {
			if (
				!this.crossedThresholds.has(threshold) &&
				this.lastRemainingSeconds > threshold &&
				remainingSeconds <= threshold
			) {
				for (const crossed of [60, 300]) {
					if (remainingSeconds <= crossed) {
						this.crossedThresholds.add(crossed);
					}
				}

				const minutes = threshold / 60;
				const message = `${minutes} minute${minutes === 1 ? '' : 's'} left for ${workflowName}.`;
				this.logger.info('backend', 'runner.threshold', {
					workflow: workflowName,
					remainingMinutes: minutes,
					alertsEnabled: this.alertsEnabled,
				});
				this.onEvent?.(message);
				if (this.alertsEnabled) {
					this.speak(message);
				}

				break;
			}
		}

		this.lastRemainingSeconds = remainingSeconds;
	}

	/**
	Clears any active interval and resets runtime state back to idle.
	*/
	private resetState(): void {
		if (this.interval !== undefined) {
			clearInterval(this.interval);
			this.interval = undefined;
		}

		this.state = 'idle';
		this.activeWorkflow = '';
		this.endTime = 0;
		this.lastRemainingSeconds = 0;
		this.crossedThresholds.clear();
	}

	/**
	 Attaches or replaces the event callback invoked for threshold, completion, stop, and launch-error notices.
	 @param onEvent Callback receiving human-readable runtime event messages.
	 */
	bindEventHandler(onEvent: (message: string) => void): void {
		this.onEvent = onEvent;
	}

	/**
	 Attaches or replaces the cleanup callback invoked when `quit()` runs.
	 @param onQuit Cleanup handler (for example, disposing the sandboxed agent session).
	 */
	bindQuitHandler(onQuit: () => void): void {
		this.onQuit = onQuit;
	}

	/**
	 Returns the current runtime status for the TUI status bar and agent checks.
	 @returns Active workflow name, remaining seconds, alert flag, and running flag.
	 */
	getStatus(): RunnerStatus {
		return {
			workflow: this.activeWorkflow,
			remainingSeconds:
				this.state === 'idle'
					? 0
					: Math.max(0, Math.ceil((this.endTime - this.now()) / 1000)),
			alertsEnabled: this.alertsEnabled,
			running: this.state !== 'idle',
		};
	}

	/**
	 Marks a workflow complete for today, opens its items in order, and starts its countdown timer.
	 @param name Workflow name (normalized and validated by `WorkflowStore.setRunStatus`).
	 @returns The started workflow, or an error if already running, missing, or invalid.
	 */
	async run(name: string): Promise<Result<Workflow>> {
		if (this.state !== 'idle') {
			const message = 'A workflow is already running.';
			this.logger.error('backend', 'runner.start.failed', {
				name,
				error: message,
			});
			return {ok: false, message};
		}

		// Single call normalizes, validates existence, marks is_run: true, and returns the workflow while still idle.
		const started = await this.store.setRunStatus(true, name);
		if (!started.ok) {
			this.logger.error('backend', 'runner.start.failed', {
				name,
				error: started.message,
			});
			return started;
		}

		const workflow = started.value;
		const durationMilliseconds = workflow.duration_minutes * 60_000;
		this.state = 'launching';
		this.activeWorkflow = workflow.name;
		this.endTime = this.now() + durationMilliseconds;
		this.lastRemainingSeconds = workflow.duration_minutes * 60;
		this.crossedThresholds.clear();
		this.stopRequested = false;

		this.logger.info('backend', 'runner.start', {
			workflow: workflow.name,
			durationMinutes: workflow.duration_minutes,
			actionsCount:
				workflow.apps.length + workflow.web_urls.length + workflow.files.length,
		});
		void this.launchAndStartTimer(workflow);
		return {ok: true, value: workflow};
	}

	/**
	 Turns audible 5-minute, 1-minute, and completion alerts on or off. Works anytime.
	 @param isEnabled `true` to enable audible alerts; `false` to mute them.
	 @returns Updated runner status.
	 */
	setAlerts(isEnabled: boolean): Result<RunnerStatus> {
		this.alertsEnabled = isEnabled;
		this.logger.info('backend', 'runner.set_alerts', {enabled: isEnabled});
		return {ok: true, value: this.getStatus()};
	}

	/**
	 Stops the currently launching or running workflow and resets state to idle.
	 @returns Updated idle runner status, or an error if no workflow is running.
	 */
	stop(): Result<RunnerStatus> {
		if (this.state === 'idle') {
			const message = 'No workflow is running.';
			this.logger.error('backend', 'runner.stop.failed', {error: message});
			return {ok: false, message};
		}

		const workflowName = this.activeWorkflow;
		this.stopRequested = true;
		this.resetState();
		this.logger.info('backend', 'runner.stop', {workflow: workflowName});
		this.onEvent?.(`Stopped ${workflowName}. Marked complete for today.`);
		return {ok: true, value: this.getStatus()};
	}

	/**
	 Stops any active workflow/timer and runs the configured quit cleanup callback.
	 @returns Success once cleanup finishes.
	 */
	quit(): Result<void> {
		const wasRunning = this.state !== 'idle';
		if (wasRunning) {
			this.stopRequested = true;
			this.resetState();
		}

		this.logger.info('backend', 'runner.quit', {wasRunning});
		this.onQuit?.();
		return {ok: true, value: undefined};
	}
}
