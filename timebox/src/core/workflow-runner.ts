import {Logger, type ILogObj} from 'tslog';
import {createWorkflowPlatform, type WorkflowPlatform} from './platform.js';
import type {
	Result,
	Workflow,
	WorkflowAction,
	WorkflowStore,
} from './workflow-store.js';

const ALERT_THRESHOLDS_SECONDS = [60, 300] as const;

export type RunnerStatus = {
	workflow: string;
	remainingSeconds: number;
	alertsEnabled: boolean;
	running: boolean;
};

export type WorkflowRunnerOptions = {
	onEvent?: (message: string) => void;
	logger?: Logger<ILogObj>;
	platform?: WorkflowPlatform;
	tickMilliseconds?: number;
	now?: () => number;
};

type ActiveRun = {
	workflowName: string;
	durationSeconds: number;
	controller: AbortController;
	endTime?: number;
	sentAlerts: Set<number>;
	timer?: ReturnType<typeof setInterval> | undefined;
};

/**
Runs one workflow at a time: opens configured items sequentially, starts a countdown timer,
emits 5-minute, 1-minute, and completion alerts, and cleans up on end, error, stop, or quit.
*/
export class WorkflowRunner {
	private readonly store: WorkflowStore;
	private readonly logger: Logger<ILogObj>;
	private readonly platform: WorkflowPlatform;
	private onEvent?: ((message: string) => void) | undefined;
	private readonly tickMilliseconds: number;
	private readonly now: () => number;

	private alertsEnabled = true;
	private active?: ActiveRun | undefined;

	/**
	 Creates a workflow runner bound to the given store.
	 @param store Workflow store used to validate and mark workflows as run.
	 @param options Optional event callback, logger, platform, and timer overrides.
	 */
	constructor(store: WorkflowStore, options: WorkflowRunnerOptions = {}) {
		this.store = store;
		this.logger =
			options.logger ??
			new Logger<ILogObj>({type: 'hidden', stack: {capture: 'off'}});
		this.platform = options.platform ?? createWorkflowPlatform();
		this.onEvent = options.onEvent;
		this.tickMilliseconds = options.tickMilliseconds ?? 1000;
		this.now = options.now ?? Date.now;
	}

	/**
	Checks completion and 1-minute / 5-minute alert thresholds on each timer tick.
	*/
	private onTick(run: ActiveRun): void {
		if (this.active !== run || run.endTime === undefined) {
			return;
		}

		const remainingSeconds = Math.max(
			0,
			Math.ceil((run.endTime - this.now()) / 1000),
		);
		const shouldSpeak = this.alertsEnabled;
		const {workflowName} = run;
		let message: string;

		if (remainingSeconds <= 0) {
			this.cleanup(run);
			this.logger.info('runner.finished', {
				workflow: workflowName,
				alertsEnabled: shouldSpeak,
			});
			message = `Timer finished for ${workflowName}.`;
		} else {
			const dueThreshold = ALERT_THRESHOLDS_SECONDS.find(
				threshold =>
					!run.sentAlerts.has(threshold) && remainingSeconds <= threshold,
			);
			if (dueThreshold === undefined) {
				return;
			}

			// Mark all crossed thresholds sent so delayed ticks (e.g. after sleep) emit only the most urgent alert.
			for (const threshold of ALERT_THRESHOLDS_SECONDS) {
				if (remainingSeconds <= threshold) {
					run.sentAlerts.add(threshold);
				}
			}

			const minutes = dueThreshold / 60;
			this.logger.info('runner.threshold', {
				workflow: workflowName,
				remainingMinutes: minutes,
				alertsEnabled: shouldSpeak,
			});
			message = `${minutes} minute${minutes === 1 ? '' : 's'} left for ${workflowName}.`;
		}

		this.onEvent?.(message);
		if (shouldSpeak) {
			void this.platform.speak(message).then(result => {
				if (!result.ok) {
					this.logger.error('runner.speak.failed', {error: result.message});
				}
			});
		}
	}

	/**
	Aborts any in-flight launch, clears the timer interval, and returns to idle if `run` is still active.
	*/
	private cleanup(run: ActiveRun): void {
		if (this.active !== run) {
			return;
		}

		run.controller.abort();
		if (run.timer !== undefined) {
			clearInterval(run.timer);
			run.timer = undefined;
		}

		this.active = undefined;
	}

	/**
	 Attaches or replaces the event callback invoked for threshold, completion, stop, and launch-error notices.
	 @param onEvent Callback receiving human-readable runtime event messages.
	 */
	bindEventHandler(onEvent: (message: string) => void): void {
		this.onEvent = onEvent;
	}

	/**
	 Returns the current runtime status for the TUI status bar.
	 @returns Active workflow name, remaining seconds (full duration while launching, `0` when idle), alert flag, and running flag.
	 */
	getStatus(): RunnerStatus {
		const run = this.active;
		let remainingSeconds = 0;
		if (run !== undefined) {
			remainingSeconds =
				run.endTime === undefined
					? run.durationSeconds
					: Math.max(0, Math.ceil((run.endTime - this.now()) / 1000));
		}

		return {
			workflow: run?.workflowName ?? '',
			remainingSeconds,
			alertsEnabled: this.alertsEnabled,
			running: run !== undefined,
		};
	}

	/**
	 Marks a workflow complete for today, opens its items in order, and then starts its countdown timer.
	 @param name Workflow name (normalized and validated by `WorkflowStore.setRunStatus`).
	 @returns The started workflow, or an error if already running, missing, or invalid.
	 */
	async run(name: string): Promise<Result<Workflow>> {
		if (this.active !== undefined) {
			const message = 'A workflow is already running.';
			this.logger.error('runner.start.failed', {name, error: message});
			return {ok: false, message};
		}

		// Mark complete before setting this.active so WorkflowStore's running-state check passes.
		const started = await this.store.setRunStatus(true, name);
		if (!started.ok) {
			this.logger.error('runner.start.failed', {name, error: started.message});
			return started;
		}

		const workflow = started.value;
		const durationSeconds = workflow.duration_minutes * 60;
		const run: ActiveRun = {
			workflowName: workflow.name,
			durationSeconds,
			controller: new AbortController(),
			// Pre-seed thresholds >= duration so e.g. a 5-minute workflow doesn't immediately emit "5 minutes left"
			sentAlerts: new Set(
				ALERT_THRESHOLDS_SECONDS.filter(
					threshold => durationSeconds <= threshold,
				),
			),
		};
		this.active = run;

		this.logger.info('runner.start', {
			workflow: workflow.name,
			durationMinutes: workflow.duration_minutes,
			actionsCount:
				workflow.apps.length + workflow.web_urls.length + workflow.files.length,
		});

		void (async () => {
			// Open all configured items sequentially
			const actions: WorkflowAction[] = [
				...workflow.apps.map(app => ({type: 'open_app', app}) as const),
				...workflow.web_urls.map(url => ({type: 'open_url', url}) as const),
				...workflow.files.map(
					filePath => ({type: 'open_file', path: filePath}) as const,
				),
			];

			for (const action of actions) {
				if (run.controller.signal.aborted) {
					return;
				}

				// eslint-disable-next-line no-await-in-loop -- Actions must open sequentially in order
				const result = await this.platform.executeAction(action);
				if (run.controller.signal.aborted) {
					return;
				}

				if (!result.ok) {
					this.logger.error('runner.action.failed', {
						workflow: workflow.name,
						type: action.type,
						error: result.message,
					});
					this.cleanup(run);
					this.onEvent?.(result.message);
					return;
				}

				this.logger.info('runner.action', {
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

			if (run.controller.signal.aborted) {
				return;
			}

			// Start the countdown timer once all items are open
			const durationMilliseconds = durationSeconds * 1000;
			run.endTime = this.now() + durationMilliseconds;
			run.timer = setInterval(() => {
				this.onTick(run);
			}, this.tickMilliseconds);
			this.logger.info('runner.timer_started', {
				workflow: workflow.name,
				durationMinutes: workflow.duration_minutes,
			});
		})();

		return {ok: true, value: workflow};
	}

	/**
	 Turns audible 5-minute, 1-minute, and completion alerts on or off. Works anytime.
	 @param isEnabled `true` to enable audible alerts; `false` to mute them.
	 @returns Updated runner status.
	 */
	setAlerts(isEnabled: boolean): Result<RunnerStatus> {
		this.alertsEnabled = isEnabled;
		this.logger.info('runner.set_alerts', {enabled: isEnabled});
		return {ok: true, value: this.getStatus()};
	}

	/**
	 Stops the currently launching or running workflow and resets state to idle.
	 @returns Updated idle runner status, or an error if no workflow is running.
	 */
	stop(): Result<RunnerStatus> {
		const run = this.active;
		if (run === undefined) {
			const message = 'No workflow is running.';
			this.logger.error('runner.stop.failed', {error: message});
			return {ok: false, message};
		}

		const {workflowName} = run;
		this.cleanup(run);
		this.logger.info('runner.stop', {workflow: workflowName});
		this.onEvent?.(`Stopped ${workflowName}. Marked complete for today.`);
		return {ok: true, value: this.getStatus()};
	}

	/**
	 Stops any active workflow/timer and logs shutdown.
	 @returns Success once cleanup finishes.
	 */
	quit(): Result<void> {
		const wasRunning = this.active !== undefined;
		if (this.active !== undefined) {
			this.cleanup(this.active);
		}

		this.logger.info('runner.quit', {wasRunning});
		return {ok: true, value: undefined};
	}
}
