import {useEffect, useMemo, useRef, useState} from 'react';
import {
	failure,
	runWorkflow,
	success,
	SystemActionExecutor,
	WORKFLOW_STOPPED_MESSAGE,
	WorkflowClock,
	type Result,
	type TimerSnapshot,
	type Workflow,
	type WorkflowStore,
} from '../core/index.js';
import {remainingWholeMinutes} from './status-bar.js';

type UseWorkflowStateOptions = {
	store: WorkflowStore;
	onAlert: (text: string) => void;
	onWorkflowEnded: (message: string) => Promise<void>;
};

const INITIAL_TIMER_SNAPSHOT: TimerSnapshot = {
	workflow: '',
	remainingSeconds: 0,
	alertsEnabled: true,
	running: false,
};

/**
 Owns the action executor, active timer, and run/stop/alert lifecycle for workflows in `store`.
 Keeps `timerSnapshot` synchronized at minute granularity while a workflow is running.
 */
export function useWorkflowState({
	store,
	onAlert,
	onWorkflowEnded,
}: UseWorkflowStateOptions) {
	const [timerSnapshot, setTimerSnapshot] = useState<TimerSnapshot>(
		INITIAL_TIMER_SNAPSHOT,
	);
	// Mirror active launch state in refs so rapid duplicate starts or stops during app launch work synchronously.
	const runningWorkflowRef = useRef('');
	const stopRequestedRef = useRef(false);
	const mountedRef = useRef(true);
	// Keep the latest callbacks in refs so the WorkflowClock never needs to be recreated.
	const onAlertRef = useRef(onAlert);
	const onWorkflowEndedRef = useRef(onWorkflowEnded);
	useEffect(() => {
		onAlertRef.current = onAlert;
		onWorkflowEndedRef.current = onWorkflowEnded;
	}, [onAlert, onWorkflowEnded]);

	const timerRef = useRef<WorkflowClock | undefined>(undefined);
	const actions = useMemo(() => new SystemActionExecutor(), []);

	useEffect(() => {
		mountedRef.current = true;
		const clock = new WorkflowClock({
			onAnnouncement(text) {
				if (!mountedRef.current) {
					return;
				}

				onAlertRef.current(text);
			},
			onTick() {
				if (!mountedRef.current || !timerRef.current) {
					return;
				}

				const snapshot = timerRef.current.getSnapshot();
				if (!snapshot.running) {
					return;
				}

				// Only commit state when the visible whole-minute count (or status/alerts flag) actually changes.
				setTimerSnapshot(previous => {
					if (
						previous.running === snapshot.running &&
						previous.workflow === snapshot.workflow &&
						previous.alertsEnabled === snapshot.alertsEnabled &&
						remainingWholeMinutes(previous.remainingSeconds) ===
							remainingWholeMinutes(snapshot.remainingSeconds)
					) {
						return previous;
					}

					return snapshot;
				});
			},
		});
		timerRef.current = clock;
		return () => {
			mountedRef.current = false;
			clock.stop();
			timerRef.current = undefined;
		};
	}, []);

	// While apps/URLs are still launching, `timer.wait()` may not have started yet; preserve the running UI flag
	// and only update `alertsEnabled` so toggling alerts before launch does not blank out the status bar.
	const syncTimerSnapshot = () => {
		const timer = timerRef.current;
		if (!timer) {
			return;
		}

		const snapshot = timer.getSnapshot();
		setTimerSnapshot(previous =>
			snapshot.running || runningWorkflowRef.current === ''
				? snapshot
				: {...previous, alertsEnabled: snapshot.alertsEnabled},
		);
	};

	/**
	 Starts a saved workflow, marks it complete for today immediately, launches its items,
	 and keeps timer UI state synchronized. Shared by `/run` and the LangChain agent.
	 */
	const startWorkflow = async (name: string): Promise<Result<Workflow>> => {
		const timer = timerRef.current;
		if (!timer) {
			return failure('Timer is not ready.');
		}

		if (timer.getSnapshot().running || runningWorkflowRef.current !== '') {
			return failure('A workflow is already running.');
		}

		const found = await store.read(name);
		if (!found.ok) {
			return found;
		}

		const marked = await store.setRunStatus(found.value.name, true);
		if (!marked.ok) {
			return marked;
		}

		const workflow = marked.value;
		runningWorkflowRef.current = workflow.name;
		stopRequestedRef.current = false;
		if (mountedRef.current) {
			setTimerSnapshot({
				...timer.getSnapshot(),
				workflow: workflow.name,
				remainingSeconds: workflow.duration_minutes * 60,
				running: true,
			});
		}

		void runWorkflow(
			workflow,
			async action => actions.execute(action),
			async current =>
				stopRequestedRef.current
					? Promise.resolve(failure(WORKFLOW_STOPPED_MESSAGE))
					: timer.wait(current),
		)
			.then(async result => {
				if (!mountedRef.current) {
					return;
				}

				setTimerSnapshot(timer.getSnapshot());
				if (result.ok) {
					await onWorkflowEndedRef.current(
						`Timer finished for ${workflow.name}.`,
					);
				} else if (result.message === WORKFLOW_STOPPED_MESSAGE) {
					await onWorkflowEndedRef.current(
						`Stopped ${workflow.name}. Marked complete for today.`,
					);
				} else {
					await onWorkflowEndedRef.current(result.message);
				}
			})
			.finally(() => {
				runningWorkflowRef.current = '';
				stopRequestedRef.current = false;
			});
		return success(workflow);
	};

	const setAlertsEnabled = (isEnabled: boolean): TimerSnapshot => {
		const timer = timerRef.current;
		if (!timer) {
			return INITIAL_TIMER_SNAPSHOT;
		}

		timer.setAlertsEnabled(isEnabled);
		if (mountedRef.current) {
			syncTimerSnapshot();
		}

		return timer.getSnapshot();
	};

	const stopWorkflow = (): Result<TimerSnapshot> => {
		const timer = timerRef.current;
		if (!timer) {
			return failure('Timer is not ready.');
		}

		const stopped = timer.stop();
		if (!stopped.ok && runningWorkflowRef.current !== '') {
			// Apps/URLs are still launching before `timer.wait()` started; cancel before the countdown begins.
			stopRequestedRef.current = true;
			const snapshot = timer.getSnapshot();
			if (mountedRef.current) {
				setTimerSnapshot(snapshot);
			}

			return success(snapshot);
		}

		const snapshot = timer.getSnapshot();
		if (mountedRef.current) {
			setTimerSnapshot(snapshot);
		}

		return stopped.ok ? success(snapshot) : stopped;
	};

	return {
		timerSnapshot,
		startWorkflow,
		setAlertsEnabled,
		stopWorkflow,
		getTimerSnapshot: () =>
			timerRef.current?.getSnapshot() ?? INITIAL_TIMER_SNAPSHOT,
	};
}
