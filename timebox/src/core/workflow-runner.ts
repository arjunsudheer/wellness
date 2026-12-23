import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import type {Readable, Writable} from 'node:stream';
import type {Workflow, WorkflowAction} from './workflow.js';

export interface ActionExecutor {
	execute(action: WorkflowAction): Promise<void>;
}

export interface StepTimer {
	wait(workflow: Workflow): Promise<void>;
}

/** Opens every workflow item in order, then starts its timer. */
export async function runWorkflow(
	workflow: Workflow,
	actions: ActionExecutor,
	timer: StepTimer,
): Promise<void> {
	const workflowActions: WorkflowAction[] = [
		...workflow.apps.map(app => ({type: 'open_app', app} as const)),
		...workflow.web_urls.map(url => ({type: 'open_url', url} as const)),
		...workflow.files.map(path => ({type: 'open_file', path} as const)),
	];
	for (const action of workflowActions) {
		await actions.execute(action);
	}
	await timer.wait(workflow);
}

export class SystemActionExecutor implements ActionExecutor {
	async execute(action: WorkflowAction): Promise<void> {
		const [command, args] = commandForAction(action);
		await spawnDetached(command, args);
	}
}

export class SystemStepTimer implements StepTimer {
	private readonly interactive: boolean;

	constructor(
		private readonly input: Readable = process.stdin,
		private readonly output: Writable = process.stdout,
		private readonly tickMilliseconds = 1000,
		interactive?: boolean,
	) {
		this.interactive =
			interactive ??
			(this.input as Readable & {isTTY?: boolean}).isTTY === true;
	}

	async wait(workflow: Workflow): Promise<void> {
		if (!this.interactive) {
			this.write(`Timer started for ${workflow.duration_minutes} minutes.\n`);
			await new Promise<void>(resolve => {
				setTimeout(resolve, workflow.duration_minutes * 60_000);
			});
			this.write(`Timer finished for ${workflow.name}.\n`);
			return;
		}

		let remainingSeconds = workflow.duration_minutes * 60;
		const terminal = createInterface({
			input: this.input,
			output: this.output,
			terminal: false,
		});
		this.write(`Timer started for ${workflow.duration_minutes} minutes.\n`);
		this.write('Commands: mute, unmute, add <minutes>, show, quit\n');
		await new Promise<void>((resolve, reject) => {
			let muted = false;
			let finished = false;
			const interval = setInterval(() => {
				remainingSeconds -= 1;
				if (!muted && (remainingSeconds === 300 || remainingSeconds === 60)) {
					const minutes = remainingSeconds / 60;
					this.write(
						`${minutes} minute${minutes === 1 ? '' : 's'} left for ${
							workflow.name
						}.\n`,
					);
				}

				if (remainingSeconds <= 0) {
					finished = true;
					clearInterval(interval);
					terminal.close();
					this.write(`Timer finished for ${workflow.name}.\n`);
					resolve();
				}
			}, this.tickMilliseconds);

			terminal.on('line', line => {
				const [command, value] = line.trim().toLowerCase().split(/\s+/, 2);
				switch (command) {
					case 'mute':
						muted = true;
						this.write('Timer announcements muted.\n');
						break;
					case 'unmute':
						muted = false;
						this.write('Timer announcements unmuted.\n');
						break;
					case 'add': {
						const minutes = Number(value);
						if (!Number.isInteger(minutes) || minutes <= 0) {
							this.write('Usage: add <positive minutes>\n');
							break;
						}

						remainingSeconds += minutes * 60;
						this.write(`Added ${minutes} minute${minutes === 1 ? '' : 's'}.\n`);
						break;
					}
					case 'show':
						this.write(
							`${formatRemaining(remainingSeconds)} left for ${
								workflow.name
							}.\n`,
						);
						break;
					case 'quit':
						finished = true;
						clearInterval(interval);
						terminal.close();
						reject(new Error('Workflow stopped by user.'));
						break;
					case '':
					case undefined:
						break;
					default:
						this.write('Use mute, unmute, add <minutes>, show, or quit.\n');
				}
			});

			terminal.on('close', () => {
				if (!finished) {
					finished = true;
					clearInterval(interval);
					reject(new Error('Timer input closed before the step finished.'));
				}
			});
		});
	}

	private write(message: string): void {
		this.output.write(message);
	}
}

function formatRemaining(seconds: number): string {
	const minutes = Math.floor(seconds / 60);
	const remainingSeconds = seconds % 60;
	return `${minutes}m ${remainingSeconds}s`;
}

export function commandForAction(
	action: WorkflowAction,
	platform = process.platform,
): [string, string[]] {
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

function spawnDetached(command: string, args: string[]): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, {stdio: 'ignore', detached: true});
		child.once('error', reject);
		child.once('spawn', () => {
			child.unref();
			resolve();
		});
	});
}
