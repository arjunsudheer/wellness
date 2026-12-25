import {useEffect, useMemo, useRef, useState} from 'react';
import {
	runWorkflow,
	SystemActionExecutor,
	WorkflowClock,
	type TimerSnapshot,
	type Workflow,
	type WorkflowStore,
} from '../core/index.js';
import {failure, success, type Result} from '../core/result.js';

type UseWorkflowStateOptions = {
	store: WorkflowStore;
	onAlert: (text: string) => void;
	onWorkflowEnded: (message: string) => Promise<void>;
};

/**
 * Owns the action executor, active timer, and run/stop/alert lifecycle for workflows in `store`.
 * Keeps `timerSnapshot` synchronized at minute granularity while a workflow is running.
 */
export function useWorkflowState({
	store,
	onAlert,
	onWorkflowEnded,
}: UseWorkflowStateOptions) {
	const [runningWorkflowName, setRunningWorkflowName] = useState('');
	const [timerSnapshot, setTimerSnapshot] = useState<TimerSnapshot>({
		workflow: '',
		remainingSeconds: 0,
		muted: false,
		running: false,
	});
	// Mirror state in a ref so rapid duplicate `/run` or agent calls are rejected before the next render flushes.
	const runningWorkflowRef = useRef('');
	const mountedRef = useRef(true);
	// Keep the latest callbacks in refs so the memoized `WorkflowClock` never needs to be recreated.
	const onAlertRef = useRef(onAlert);
	onAlertRef.current = onAlert;
	const onWorkflowEndedRef = useRef(onWorkflowEnded);
	onWorkflowEndedRef.current = onWorkflowEnded;

	const timer = useMemo(
		() =>
			new WorkflowClock(text => {
				if (!mountedRef.current) return;
				onAlertRef.current(text);
			}),
		[],
	);
	const actions = useMemo(() => new SystemActionExecutor(), []);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	// Sync initial clock state once on mount.
	useEffect(() => {
		setTimerSnapshot(timer.getSnapshot());
	}, [timer]);

	// Poll the clock every second while active, but only commit state when the visible whole-minute count
	// (or status/mute flag) actually changes to avoid unnecessary transcript re-renders.
	useEffect(() => {
		if (!runningWorkflowName) return;
		const interval = setInterval(() => {
			const snapshot = timer.getSnapshot();
			if (!snapshot.running) return;
			setTimerSnapshot(previous => {
				const previousMinutes = Math.max(
					0,
					Math.ceil(previous.remainingSeconds / 60),
				);
				const nextMinutes = Math.max(
					0,
					Math.ceil(snapshot.remainingSeconds / 60),
				);
				if (
					previous.running === snapshot.running &&
					previous.workflow === snapshot.workflow &&
					previous.muted === snapshot.muted &&
					previousMinutes === nextMinutes
				) {
					return previous;
				}
				return snapshot;
			});
		}, 1000);
		return () => clearInterval(interval);
	}, [runningWorkflowName, timer]);

	// While apps/URLs are still launching, `timer.wait()` may not have started yet; preserve the running UI flag
	// and only update `muted` so toggling alerts before launch does not blank out the status bar.
	const syncTimerSnapshot = () => {
		const snapshot = timer.getSnapshot();
		setTimerSnapshot(previous =>
			snapshot.running || !runningWorkflowRef.current
				? snapshot
				: {...previous, muted: snapshot.muted},
		);
	};

	/**
	 * Starts a saved workflow, marks it complete for today immediately, launches its items,
	 * and keeps timer UI state synchronized. Shared by `/run` and the LangChain agent.
	 */
	const startWorkflow = async (name: string): Promise<Result<Workflow>> => {
		if (timer.getSnapshot().running || runningWorkflowRef.current) {
			return failure('A workflow is already running.');
		}
		const found = await store.read(name);
		if (!found.ok) return found;
		const marked = await store.setRunStatus(found.value.name, true);
		if (!marked.ok) return marked;
		const workflow = marked.value;
		runningWorkflowRef.current = workflow.name;
		if (mountedRef.current) {
			setRunningWorkflowName(workflow.name);
			setTimerSnapshot({
				...timer.getSnapshot(),
				workflow: workflow.name,
				remainingSeconds: workflow.duration_minutes * 60,
				running: true,
			});
		}
		void runWorkflow(
			workflow,
			action => actions.execute(action),
			current => timer.wait(current),
		)
			.then(async result => {
				if (!mountedRef.current) return;
				setTimerSnapshot(timer.getSnapshot());
				if (result.ok) {
					await onWorkflowEndedRef.current(
						`Timer finished for ${workflow.name}.`,
					);
				} else if (result.message === 'Workflow stopped by user.') {
					await onWorkflowEndedRef.current(
						`Stopped ${workflow.name}. Marked complete for today.`,
					);
				} else {
					await onWorkflowEndedRef.current(result.message);
				}
			})
			.finally(() => {
				runningWorkflowRef.current = '';
				if (mountedRef.current) setRunningWorkflowName('');
			});
		return success(workflow);
	};

	const setAlertsEnabled = (enabled: boolean): TimerSnapshot => {
		if (enabled) timer.unmute();
		else timer.mute();
		if (mountedRef.current) syncTimerSnapshot();
		return timer.getSnapshot();
	};

	const stopWorkflow = (): Result<TimerSnapshot> => {
		const stopped = timer.stop();
		const snapshot = timer.getSnapshot();
		if (mountedRef.current) setTimerSnapshot(snapshot);
		return stopped.ok ? success(snapshot) : stopped;
	};

	return {
		runningWorkflowName,
		timerSnapshot,
		startWorkflow,
		setAlertsEnabled,
		stopWorkflow,
		getTimerSnapshot: () => timer.getSnapshot(),
	};
}
