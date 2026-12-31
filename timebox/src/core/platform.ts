import {execFile, spawn} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import type {Result, WorkflowAction} from './workflow-store.js';

type SpawnDetachedFunction = (
	command: string,
	arguments_: string[],
) => Promise<Result<void>>;

type WslPathConverter = (filePath: string) => Promise<Result<string>>;

/**
Platform-specific boundary for launching workflow items and speaking timer alerts.
*/
export type WorkflowPlatform = {
	/**
	Opens an app, URL, or file using the OS launcher.
	*/
	executeAction: (action: WorkflowAction) => Promise<Result<void>>;
	/**
	Speaks an alert message using OS text-to-speech.
	*/
	speak: (message: string) => Promise<Result<void>>;
};

/**
Expands a leading `~/` to the current user's home directory at launch time.
*/
function expandHomePath(filePath: string): string {
	return filePath.startsWith('~/')
		? path.join(os.homedir(), filePath.slice(2))
		: filePath;
}

/**
Starts a detached operating-system process without keeping the CLI alive.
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

// WSL reports process.platform === 'linux', so check WSL-provided env vars / kernel release.
function isWslEnvironment(): boolean {
	return (
		(process.env['WSL_DISTRO_NAME'] ?? '') !== '' ||
		(process.env['WSL_INTEROP'] ?? '') !== '' ||
		/microsoft|wsl/iv.test(os.release())
	);
}

/**
 Native Linux workflow platform using `xdg-open` and `spd-say`/`espeak-ng`/`espeak`.
 */
export class LinuxPlatform implements WorkflowPlatform {
	private readonly spawnDetached: SpawnDetachedFunction;

	/**
	 Creates a Linux platform implementation.
	 @param spawnDetached Optional process launcher override for tests.
	 */
	constructor(spawnDetached: SpawnDetachedFunction = defaultSpawnDetached) {
		this.spawnDetached = spawnDetached;
	}

	/**
	 Opens an app directly, or launches URLs and `~/`-expanded file paths with `xdg-open`.
	 @param action Workflow action to execute.
	 @returns Success once the detached process spawns, or a spawn error.
	 */
	async executeAction(action: WorkflowAction): Promise<Result<void>> {
		if (action.type === 'open_app') {
			return this.spawnDetached(action.app, []);
		}

		const target =
			action.type === 'open_url' ? action.url : expandHomePath(action.path);
		return this.spawnDetached('xdg-open', [target]);
	}

	/**
	 Speaks an alert message by trying `spd-say`, `espeak-ng`, and `espeak` in order.
	 @param message Alert text to speak.
	 @returns Success on the first working speech command, or the last failure.
	 */
	async speak(message: string): Promise<Result<void>> {
		const candidates: Array<[string, string[]]> = [
			['spd-say', [message]],
			['espeak-ng', [message]],
			['espeak', [message]],
		];
		let lastFailure: Result<void> = {
			ok: false,
			message: 'No speech command available.',
		};
		for (const [command, arguments_] of candidates) {
			// eslint-disable-next-line no-await-in-loop -- Try fallbacks only when the previous command fails to spawn.
			const result = await this.spawnDetached(command, arguments_);
			if (result.ok) {
				return result;
			}

			lastFailure = result;
		}

		return lastFailure;
	}
}

/**
 Apple macOS workflow platform using `open` and `say`.
 */
export class MacPlatform implements WorkflowPlatform {
	private readonly spawnDetached: SpawnDetachedFunction;

	/**
	 Creates a macOS platform implementation.
	 @param spawnDetached Optional process launcher override for tests.
	 */
	constructor(spawnDetached: SpawnDetachedFunction = defaultSpawnDetached) {
		this.spawnDetached = spawnDetached;
	}

	/**
	 Opens an app via `open -a`, or launches URLs and `~/`-expanded file paths with `open`.
	 @param action Workflow action to execute.
	 @returns Success once the detached process spawns, or a spawn error.
	 */
	async executeAction(action: WorkflowAction): Promise<Result<void>> {
		if (action.type === 'open_app') {
			return this.spawnDetached('open', ['-a', action.app]);
		}

		const target =
			action.type === 'open_url' ? action.url : expandHomePath(action.path);
		return this.spawnDetached('open', [target]);
	}

	/**
	 Speaks an alert message using macOS `say`.
	 @param message Alert text to speak.
	 @returns Success once the detached process spawns, or a spawn error.
	 */
	async speak(message: string): Promise<Result<void>> {
		return this.spawnDetached('say', [message]);
	}
}

/**
 WSL workflow platform launching Windows items via PowerShell `Start-Process`
 and speaking alerts via `System.Speech`.
 */
export class WslPlatform implements WorkflowPlatform {
	private readonly spawnDetached: SpawnDetachedFunction;
	private readonly wslPathConverter: WslPathConverter;

	/**
	 Creates a WSL platform implementation.
	 @param spawnDetached Optional process launcher override for tests.
	 @param wslPathConverter Optional `wslpath -w` converter override for tests.
	 */
	constructor(
		spawnDetached: SpawnDetachedFunction = defaultSpawnDetached,
		wslPathConverter?: WslPathConverter,
	) {
		this.spawnDetached = spawnDetached;
		this.wslPathConverter =
			wslPathConverter ??
			(async filePath => this.convertToWindowsPath(filePath));
	}

	/**
	 Checks whether a file path is already a Windows drive or UNC path.
	 @param filePath Path to inspect.
	 @returns `true` if the path starts with a drive letter or `\\`.
	 */
	private isWindowsPath(filePath: string): boolean {
		return /^(?:[a-z]:[\/\\]|\\\\)/iv.test(filePath);
	}

	/**
	 Wraps a string as a single-quoted literal PowerShell argument.
	 @param value Raw argument text.
	 @returns Safely single-quoted PowerShell literal.
	 */
	private quotePowerShellArgument(value: string): string {
		return `'${value.replaceAll("'", "''")}'`;
	}

	/**
	 Converts a WSL/Linux file path to a Windows path using `wslpath -w`.
	 @param filePath WSL/Linux path (leading `~/` is expanded first).
	 @returns Converted Windows path, or an error if `wslpath` fails or returns empty output.
	 */
	private async convertToWindowsPath(
		filePath: string,
	): Promise<Result<string>> {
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
	 Launches an app, URL, or file through Windows PowerShell `Start-Process`.
	 Non-Windows file paths are converted with `wslpath -w` before launching.
	 @param action Workflow action to execute.
	 @returns Success once the detached process spawns, or a conversion/spawn error.
	 */
	async executeAction(action: WorkflowAction): Promise<Result<void>> {
		let target: string;
		if (action.type === 'open_app') {
			target = action.app;
		} else if (action.type === 'open_url') {
			target = action.url;
		} else if (this.isWindowsPath(action.path)) {
			target = action.path;
		} else {
			const converted = await this.wslPathConverter(action.path);
			if (!converted.ok) {
				return converted;
			}

			target = converted.value;
		}

		return this.spawnDetached('powershell.exe', [
			'-NoProfile',
			'-NonInteractive',
			'-Command',
			`Start-Process -FilePath ${this.quotePowerShellArgument(target)}`,
		]);
	}

	/**
	 Speaks an alert message through Windows `System.Speech.Synthesis.SpeechSynthesizer`.
	 @param message Alert text to speak.
	 @returns Success once the detached process spawns, or a spawn error.
	 */
	async speak(message: string): Promise<Result<void>> {
		return this.spawnDetached('powershell.exe', [
			'-NoProfile',
			'-NonInteractive',
			'-Command',
			`Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).Speak(${this.quotePowerShellArgument(message)})`,
		]);
	}
}

/**
 Creates the `WorkflowPlatform` implementation matching the current runtime environment.
 @param platform Node platform override (defaults to `process.platform`).
 @param isWsl WSL override (defaults to checking WSL env vars and kernel release on Linux).
 @returns Concrete platform instance (`MacPlatform`, `WslPlatform`, or `LinuxPlatform`).
 */
export function createWorkflowPlatform(
	platform: NodeJS.Platform = process.platform,
	isWsl: boolean = platform === 'linux' && isWslEnvironment(),
): WorkflowPlatform {
	if (platform === 'darwin') {
		return new MacPlatform();
	}

	return platform === 'linux' && isWsl
		? new WslPlatform()
		: new LinuxPlatform();
}
