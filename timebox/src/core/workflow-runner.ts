import {execFile, spawn} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {errorMessage, failure, success, type Result} from './result.js';
import type {Workflow, WorkflowAction} from './workflow.js';

export const WORKFLOW_STOPPED_MESSAGE = 'Workflow stopped by user.';

export type TimerSnapshot = {
	workflow: string;
	remainingSeconds: number;
	alertsEnabled: boolean;
	running: boolean;
};

/**
 Runs a workflow's open actions in order, then starts its timer.
 @param workflow Validated workflow whose apps, URLs, and files should open.
 @param executeAction Function that opens one workflow action and reports failure as a result.
 @param waitForTimer Function that starts and waits for the workflow timer.
 @returns The first action failure, or the result returned by the timer.
 */
export async function runWorkflow(
	workflow: Workflow,
	executeAction: (action: WorkflowAction) => Promise<Result<void>>,
	waitForTimer: (workflow: Workflow) => Promise<Result<void>>,
): Promise<Result<void>> {
	const workflowActions: WorkflowAction[] = [
		...workflow.apps.map(app => ({type: 'open_app', app}) as const),
		...workflow.web_urls.map(url => ({type: 'open_url', url}) as const),
		...workflow.files.map(
			filePath => ({type: 'open_file', path: filePath}) as const,
		),
	];
	for (const action of workflowActions) {
		// eslint-disable-next-line no-await-in-loop -- Actions must execute sequentially in order.
		const result = await executeAction(action);
		if (!result.ok) {
			return result;
		}
	}

	return waitForTimer(workflow);
}

export type WorkflowClockOptions = {
	onAnnouncement?: (message: string) => void;
	tickMilliseconds?: number;
	now?: () => number;
	onTick?: () => void;
	speak?: (message: string) => void;
};

/**
Countdown state for an active workflow timer.
*/
export class WorkflowClock {
	private activeWorkflow = '';
	private endTime = 0;
	private alertsEnabled = true;
	private interval?: ReturnType<typeof setInterval> | undefined;
	private finish?: ((result: Result<void>) => void) | undefined;
	private lastRemainingSeconds = 0;
	private readonly crossedThresholds = new Set<number>();
	private readonly onAnnouncement?: ((message: string) => void) | undefined;
	private readonly tickMilliseconds: number;
	private readonly now: () => number;
	private readonly onTick?: (() => void) | undefined;
	private readonly speak: (message: string) => void;

	/**
	 Creates a countdown clock.
	 @param options Optional callbacks, tick interval, clock source, and audible alert handler.
	 */
	constructor(options: WorkflowClockOptions = {}) {
		this.onAnnouncement = options.onAnnouncement;
		this.tickMilliseconds = options.tickMilliseconds ?? 1000;
		this.now = options.now ?? Date.now;
		this.onTick = options.onTick;
		this.speak =
			options.speak ??
			(message => {
				void speakMessage(message);
			});
	}

	/**
	Updates threshold alerts, notifies tick observers, and completes the timer at zero.
	*/
	private tick(workflowName: string): void {
		const {remainingSeconds} = this.getSnapshot();
		if (remainingSeconds <= 0) {
			if (this.finish && this.alertsEnabled) {
				this.speak(`Timer finished for ${workflowName}.`);
			}

			this.complete(success(undefined));
			return;
		}

		// Check the lowest threshold first so a delayed tick (e.g. after sleep) emits only the most urgent reminder.
		for (const threshold of [60, 300]) {
			if (
				!this.crossedThresholds.has(threshold) &&
				this.lastRemainingSeconds > threshold &&
				remainingSeconds <= threshold
			) {
				// Record every threshold at or above the current remaining time so clock drift cannot replay it.
				for (const crossed of [60, 300]) {
					if (remainingSeconds <= crossed) {
						this.crossedThresholds.add(crossed);
					}
				}

				const minutes = threshold / 60;
				const message = `${minutes} minute${minutes === 1 ? '' : 's'} left for ${workflowName}.`;
				this.onAnnouncement?.(message);
				if (this.alertsEnabled) {
					this.speak(message);
				}

				break;
			}
		}

		this.lastRemainingSeconds = remainingSeconds;
		this.onTick?.();
	}

	/**
	Clears active countdown state and resolves the current wait operation.
	*/
	private complete(result: Result<void>): void {
		if (!this.finish) {
			return;
		}

		clearInterval(this.interval);
		this.interval = undefined;
		const resolve = this.finish;
		this.finish = undefined;
		this.activeWorkflow = '';
		this.endTime = 0;
		this.lastRemainingSeconds = 0;
		this.crossedThresholds.clear();
		resolve(result);
	}

	/**
	 Returns a snapshot of the current timer state.
	 @returns Current workflow name, remaining seconds, alerts state, and running state.
	 */
	getSnapshot(): TimerSnapshot {
		return {
			workflow: this.activeWorkflow,
			remainingSeconds:
				this.activeWorkflow === ''
					? 0
					: Math.max(0, Math.ceil((this.endTime - this.now()) / 1000)),
			alertsEnabled: this.alertsEnabled,
			running: Boolean(this.activeWorkflow),
		};
	}

	/**
	 Starts counting down the workflow duration.
	 @param workflow Workflow whose duration controls the countdown.
	 @returns Success at zero, or a failure result when stopped or already running.
	 */
	async wait(workflow: Workflow): Promise<Result<void>> {
		if (this.activeWorkflow !== '') {
			return failure('A workflow timer is already running.');
		}

		this.activeWorkflow = workflow.name;
		const durationMilliseconds = workflow.duration_minutes * 60_000;
		this.endTime = this.now() + durationMilliseconds;
		this.lastRemainingSeconds = workflow.duration_minutes * 60;
		this.crossedThresholds.clear();
		return new Promise(resolve => {
			this.finish = resolve;
			this.interval = setInterval(() => {
				this.tick(workflow.name);
			}, this.tickMilliseconds);
		});
	}

	/**
	Enables or disables audible alerts for five-minute, one-minute, and completion notices.
	*/
	setAlertsEnabled(isEnabled: boolean): void {
		this.alertsEnabled = isEnabled;
	}

	/**
	 Stops the active workflow timer.
	 @returns Success after stopping, or a message when no timer is active.
	 */
	stop(): Result<void> {
		if (!this.finish) {
			return failure('No workflow is running.');
		}

		this.complete(failure(WORKFLOW_STOPPED_MESSAGE));
		return success(undefined);
	}
}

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
				resolve(failure(`Could not convert WSL path '${filePath}': ${detail}`));
				return;
			}

			const converted = stdout.trim();
			resolve(
				converted === ''
					? failure(
							`Could not convert WSL path '${filePath}': wslpath returned an empty path.`,
						)
					: success(converted),
			);
		});
	});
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
 Tries fallback commands in order when earlier binaries are unavailable.
 */
export async function speakMessage(
	message: string,
	platform?: NodeJS.Platform,
	isWsl?: boolean,
	spawnDetached: (
		command: string,
		arguments_: string[],
	) => Promise<Result<void>> = defaultSpawnDetached,
): Promise<Result<void>> {
	const commands = speechCommandsForMessage(message, platform, isWsl);
	let lastFailure: Result<void> = failure('No speech command available.');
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
			resolve(failure(errorMessage(error)));
			return;
		}

		child.once('error', error => {
			resolve(failure(error.message));
		});
		child.once('spawn', () => {
			child.unref();
			resolve(success(undefined));
		});
	});
}

type SystemActionExecutorOptions = {
	wslPathConverter?: (filePath: string) => Promise<Result<string>>;
	spawnDetached?: (
		command: string,
		arguments_: string[],
	) => Promise<Result<void>>;
};

export class SystemActionExecutor {
	private readonly platform: NodeJS.Platform;
	private readonly wsl: boolean;
	private readonly wslPathConverter: (
		filePath: string,
	) => Promise<Result<string>>;

	private readonly spawnDetached: (
		command: string,
		arguments_: string[],
	) => Promise<Result<void>>;

	/**
	 Creates a system action executor.
	 @param platform Platform used when mapping open actions to OS commands. Omit to auto-detect platform and WSL.
	 @param isWsl Override WSL detection; defaults to auto-detect only when `platform` is omitted.
	 @param options Injectable WSL path converter and process spawner for tests.
	 */
	constructor(
		platform?: NodeJS.Platform,
		isWsl?: boolean,
		options: SystemActionExecutorOptions = {},
	) {
		this.platform = platform ?? process.platform;
		this.wsl =
			this.platform === 'linux' &&
			(isWsl ?? (platform === undefined && isWslEnvironment()));
		this.wslPathConverter = options.wslPathConverter ?? convertToWindowsPath;
		this.spawnDetached = options.spawnDetached ?? defaultSpawnDetached;
	}

	/**
	 Launches the application, URL, or file associated with an action.
	 @param action Open action from the workflow.
	 @returns Success after the process starts, or a failure message from the operating system.
	 */
	async execute(action: WorkflowAction): Promise<Result<void>> {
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

		const [command, arguments_] = this.commandForAction(resolvedAction);
		return this.spawnDetached(command, arguments_);
	}

	/**
	 Maps an open action to its platform command without launching it.
	 @param action Action to map.
	 @returns Executable name and its argument list.
	 */
	commandForAction(action: WorkflowAction): [string, string[]] {
		if (this.wsl) {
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
			return this.platform === 'darwin'
				? ['open', ['-a', action.app]]
				: [action.app, []];
		}

		const target = action.type === 'open_url' ? action.url : action.path;
		if (this.platform === 'darwin') {
			return ['open', [target]];
		}

		if (this.platform === 'win32') {
			return ['explorer.exe', [target]];
		}

		return ['xdg-open', [target]];
	}
}
