import {execFile, spawn} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import type {Readable, Writable} from 'node:stream';
import {failure, success, type Result} from './result.js';
import type {Workflow, WorkflowAction} from './workflow.js';

export type TimerSnapshot = {
	workflow: string;
	remainingSeconds: number;
	muted: boolean;
	running: boolean;
};

/**
 * Runs a workflow's open actions in order, then starts its timer.
 * @param workflow Validated workflow whose apps, URLs, and files should open.
 * @param executeAction Function that opens one workflow action and reports failure as a result.
 * @param waitForTimer Function that starts and waits for the workflow timer.
 * @returns The first action failure, or the result returned by the timer.
 */
export async function runWorkflow(
	workflow: Workflow,
	executeAction: (action: WorkflowAction) => Promise<Result<void>>,
	waitForTimer: (workflow: Workflow) => Promise<Result<void>>,
): Promise<Result<void>> {
	const workflowActions: WorkflowAction[] = [
		...workflow.apps.map(app => ({type: 'open_app', app} as const)),
		...workflow.web_urls.map(url => ({type: 'open_url', url} as const)),
		...workflow.files.map(path => ({type: 'open_file', path} as const)),
	];
	for (const action of workflowActions) {
		const result = await executeAction(action);
		if (!result.ok) return result;
	}
	return waitForTimer(workflow);
}

/** Shared countdown state used by both terminal front ends. */
export class WorkflowClock {
	private activeWorkflow = '';
	private endTime = 0;
	private muted = false;
	private interval?: ReturnType<typeof setInterval> | undefined;
	private finish?: ((result: Result<void>) => void) | undefined;
	private lastRemainingSeconds = 0;
	private readonly onAnnouncement: (message: string) => void;
	private readonly tickMilliseconds: number;
	private readonly now: () => number;

	/**
	 * Creates a countdown clock.
	 * @param onAnnouncement Called when an unmuted five-minute or one-minute threshold is crossed.
	 * @param tickMilliseconds Interval used to check countdown thresholds.
	 * @param now Clock source, injectable to test countdown behavior without waiting real minutes.
	 */
	constructor(
		onAnnouncement: (message: string) => void = () => {},
		tickMilliseconds = 1000,
		now: () => number = Date.now,
	) {
		this.onAnnouncement = onAnnouncement;
		this.tickMilliseconds = tickMilliseconds;
		this.now = now;
	}

	/** @returns Current workflow name, remaining seconds, mute state, and running state. */
	getSnapshot(): TimerSnapshot {
		return {
			workflow: this.activeWorkflow,
			remainingSeconds: this.activeWorkflow
				? Math.max(0, Math.ceil((this.endTime - this.now()) / 1000))
				: 0,
			muted: this.muted,
			running: Boolean(this.activeWorkflow),
		};
	}

	/**
	 * Starts counting down the workflow duration.
	 * @param workflow Workflow whose duration controls the countdown.
	 * @returns Success at zero, or a failure result when stopped or already running.
	 */
	wait(workflow: Workflow): Promise<Result<void>> {
		if (this.activeWorkflow) return Promise.resolve(failure('A workflow timer is already running.'));
		this.activeWorkflow = workflow.name;
		this.endTime = this.now() + workflow.duration_minutes * 60_000;
		this.lastRemainingSeconds = workflow.duration_minutes * 60;
		return new Promise(resolve => {
			this.finish = resolve;
			this.interval = setInterval(() => this.tick(workflow.name), this.tickMilliseconds);
		});
	}

	/** Suppresses the five-minute and one-minute announcements. */
	mute(): void {
		this.muted = true;
	}

	/** Enables timer threshold announcements. */
	unmute(): void {
		this.muted = false;
	}

	/**
	 * Adds time to an active countdown.
	 * @param minutes Positive whole number of minutes to add.
	 * @returns Success when added, or a message if the value or timer state is invalid.
	 */
	addTime(minutes: number): Result<void> {
		if (!this.activeWorkflow) return failure('No workflow timer is running.');
		if (!Number.isInteger(minutes) || minutes < 1) return failure('Use a positive whole number of minutes.');
		this.endTime += minutes * 60_000;
		return success(undefined);
	}

	/** @returns Success after stopping, or a message when no timer is active. */
	stop(): Result<void> {
		if (!this.finish) return failure('No workflow is running.');
		this.complete(failure('Workflow stopped by user.'));
		return success(undefined);
	}

	/** Updates threshold announcements and completes the timer at zero. */
	private tick(workflowName: string): void {
		const remainingSeconds = this.getSnapshot().remainingSeconds;
		if (remainingSeconds <= 0) {
			this.complete(success(undefined));
			return;
		}
		if (!this.muted) {
			for (const threshold of [300, 60]) {
				if (this.lastRemainingSeconds > threshold && remainingSeconds <= threshold) {
					const minutes = threshold / 60;
					this.onAnnouncement(`${minutes} minute${minutes === 1 ? '' : 's'} left for ${workflowName}.`);
				}
			}
		}
		this.lastRemainingSeconds = remainingSeconds;
	}

	/** Clears active countdown state and resolves the current wait operation. */
	private complete(result: Result<void>): void {
		if (!this.finish) return;
		clearInterval(this.interval);
		this.interval = undefined;
		const resolve = this.finish;
		this.finish = undefined;
		this.activeWorkflow = '';
		this.endTime = 0;
		this.lastRemainingSeconds = 0;
		resolve(result);
	}
}

const WINDOWS_PATH_PATTERN = /^(?:[a-zA-Z]:[\\/]|\\\\)/;

/**
 * Detects whether the current process is running inside Windows Subsystem for Linux.
 * @param env Environment variables to inspect.
 * @param release Kernel release string to inspect when WSL env vars are absent.
 * @returns `true` when WSL indicators are present.
 */
export function isWslEnvironment(
	env: NodeJS.ProcessEnv = process.env,
	release: string = os.release(),
): boolean {
	return Boolean(env['WSL_DISTRO_NAME'] || env['WSL_INTEROP']) || /microsoft|wsl/i.test(release);
}

/** Quotes a string as a literal PowerShell single-quoted argument. */
function quotePowerShellArg(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

/** Converts a WSL/Linux file path to a Windows path using `wslpath -w`. */
function convertToWindowsPath(filePath: string): Promise<Result<string>> {
	const expanded = filePath.startsWith('~/')
		? path.join(os.homedir(), filePath.slice(2))
		: filePath;
	const resolved = path.resolve(expanded);
	return new Promise(resolve => {
		execFile('wslpath', ['-w', resolved], (error, stdout, stderr) => {
			if (error) {
				const detail = stderr.trim() || error.message;
				resolve(failure(`Could not convert WSL path '${filePath}': ${detail}`));
				return;
			}
			const converted = stdout.trim();
			resolve(converted
				? success(converted)
				: failure(`Could not convert WSL path '${filePath}': wslpath returned an empty path.`));
		});
	});
}

export class SystemActionExecutor {
	private readonly platform: NodeJS.Platform;
	private readonly wsl: boolean;
	private readonly wslPathConverter: (filePath: string) => Promise<Result<string>>;

	/**
	 * @param platform Platform used when mapping open actions to OS commands. Omit to auto-detect platform and WSL.
	 * @param wsl Override WSL detection; defaults to auto-detect only when `platform` is omitted.
	 * @param wslPathConverter Converts WSL paths to Windows paths before launching files.
	 */
	constructor(
		platform?: NodeJS.Platform,
		wsl?: boolean,
		wslPathConverter: (filePath: string) => Promise<Result<string>> = convertToWindowsPath,
	) {
		this.platform = platform ?? process.platform;
		this.wsl = this.platform === 'linux' && (wsl ?? (platform === undefined && isWslEnvironment()));
		this.wslPathConverter = wslPathConverter;
	}

	/**
	 * Launches the application, URL, or file associated with an action.
	 * @param action Open action from the workflow.
	 * @returns Success after the process starts, or a failure message from the operating system.
	 */
	async execute(action: WorkflowAction): Promise<Result<void>> {
		let resolvedAction = action;
		if (this.wsl && action.type === 'open_file' && !WINDOWS_PATH_PATTERN.test(action.path)) {
			const converted = await this.wslPathConverter(action.path);
			if (!converted.ok) return converted;
			resolvedAction = {type: 'open_file', path: converted.value};
		}
		const [command, args] = this.commandForAction(resolvedAction);
		return this.spawnDetached(command, args);
	}

	/**
	 * Maps an open action to its platform command without launching it.
	 * @param action Action to map.
	 * @returns Executable name and its argument list.
	 */
	commandForAction(action: WorkflowAction): [string, string[]] {
		if (this.wsl) {
			const target = action.type === 'open_app'
				? action.app
				: action.type === 'open_url'
					? action.url
					: action.path;
			return [
				'powershell.exe',
				['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath ${quotePowerShellArg(target)}`],
			];
		}

		if (action.type === 'open_app') {
			return this.platform === 'darwin'
				? ['open', ['-a', action.app]]
				: [action.app, []];
		}

		const target = action.type === 'open_url' ? action.url : action.path;
		if (this.platform === 'darwin') return ['open', [target]];
		if (this.platform === 'win32') return ['explorer.exe', [target]];
		return ['xdg-open', [target]];
	}

	/**
	 * Starts a detached operating-system process.
	 * @param command Executable to start.
	 * @param args Arguments passed to that executable.
	 * @returns Success when spawned, or a failure message when launch fails.
	 */
	protected spawnDetached(command: string, args: string[]): Promise<Result<void>> {
		return new Promise(resolve => {
			let child;
			try {
				child = spawn(command, args, {stdio: 'ignore', detached: true});
			} catch (error) {
				resolve(failure(error instanceof Error ? error.message : String(error)));
				return;
			}
			child.once('error', error => resolve(failure(error.message)));
			child.once('spawn', () => {
				child.unref();
				resolve(success(undefined));
			});
		});
	}
}

export class SystemStepTimer {
	private readonly input: Readable;
	private readonly output: Writable;
	private readonly tickMilliseconds: number;
	private readonly interactive: boolean;
	private clock?: WorkflowClock;

	/**
	 * Creates a CLI timer adapter.
	 * @param input Stream used for timer commands.
	 * @param output Stream used for status and timer messages.
	 * @param tickMilliseconds Countdown polling interval.
	 * @param interactive Whether to accept terminal controls; defaults to whether input is a TTY.
	 */
	constructor(
		input: Readable = process.stdin,
		output: Writable = process.stdout,
		tickMilliseconds = 1000,
		interactive?: boolean,
	) {
		this.input = input;
		this.output = output;
		this.tickMilliseconds = tickMilliseconds;
		this.interactive = interactive ?? (this.input as Readable & {isTTY?: boolean}).isTTY === true;
	}

	/**
	 * Runs the shared clock and accepts timer commands when interactive.
	 * @param workflow Workflow duration and name used by the countdown.
	 * @returns Success when time expires, or a failure message if the user stops or input closes.
	 */
	async wait(workflow: Workflow): Promise<Result<void>> {
		this.clock = new WorkflowClock(message => this.output.write(`${message}\n`), this.tickMilliseconds);
		this.output.write(`Timer started for ${workflow.duration_minutes} minutes.\n`);
		if (!this.interactive) {
			const result = await this.clock.wait(workflow);
			this.output.write(`Timer finished for ${workflow.name}.\n`);
			return result;
		}

		const terminal = createInterface({input: this.input, output: this.output, terminal: false});
		this.output.write('Commands: mute, unmute, add <minutes>, show, quit\n');
		const waiting = this.clock.wait(workflow);
		let timerFinished = false;
		terminal.on('close', () => {
			if (!timerFinished) this.clock?.stop();
		});
		terminal.on('line', line => {
			const [command, value] = line.trim().toLowerCase().split(/\s+/, 2);
			switch (command) {
				case 'mute':
					this.clock?.mute();
					this.output.write('Timer announcements muted.\n');
					break;
				case 'unmute':
					this.clock?.unmute();
					this.output.write('Timer announcements unmuted.\n');
					break;
				case 'add': {
					const added = this.clock?.addTime(Number(value));
					this.output.write(added?.ok ? `Added ${value} minutes.\n` : `${added?.message ?? 'No workflow is running.'}\n`);
					break;
				}
				case 'show':
					this.output.write(`${this.formatRemaining(this.clock?.getSnapshot().remainingSeconds ?? 0)} left for ${workflow.name}.\n`);
					break;
				case 'quit': {
					const stopped = this.clock?.stop();
					if (!stopped?.ok) this.output.write(`${stopped?.message ?? 'No workflow is running.'}\n`);
					break;
				}
				case '':
				case undefined:
					break;
				default:
					this.output.write('Use mute, unmute, add <minutes>, show, or quit.\n');
			}
		});
		const result = await waiting;
		timerFinished = true;
		terminal.close();
		if (!result.ok && result.message === 'Workflow stopped by user.') return result;
		this.output.write(`Timer finished for ${workflow.name}.\n`);
		return result;
	}

	/**
	 * Formats the current remaining time for the `show` command.
	 * @param seconds Remaining seconds.
	 * @returns A string in `Xm Ys` form.
	 */
	private formatRemaining(seconds: number): string {
		const minutes = Math.floor(seconds / 60);
		const remainingSeconds = seconds % 60;
		return `${minutes}m ${remainingSeconds}s`;
	}
}
