import {useEffect, useMemo, useRef, useState} from 'react';
import {
	createLlamaServeManager,
	createSandboxedTimeboxAgent,
	type WorkflowAgentHost,
} from '../agent/index.js';

type UseAgentSessionOptions = {
	host: WorkflowAgentHost;
	onMessage: (text: string) => void;
};

/**
 * Manages the `llama serve` lifecycle, sandboxed LangChain agent instance,
 * busy state, and serialized message dispatch.
 */
export function useAgentSession({host, onMessage}: UseAgentSessionOptions) {
	const [agentBusy, setAgentBusy] = useState(false);
	// Ref mirror prevents overlapping `sendMessage` calls during the same tick before `agentBusy` re-renders.
	const agentBusyRef = useRef(false);
	const mountedRef = useRef(true);
	// Delegate through refs so the memoized agent (and its Docker sandbox) is created once per `store`.
	const agentHostRef = useRef<WorkflowAgentHost>(host);
	agentHostRef.current = host;
	const onMessageRef = useRef(onMessage);
	onMessageRef.current = onMessage;

	const {store} = host;
	const llamaServer = useMemo(() => createLlamaServeManager(), []);
	const agent = useMemo(
		() =>
			createSandboxedTimeboxAgent({
				host: {
					store,
					startWorkflow: name => agentHostRef.current.startWorkflow(name),
					setAlertsEnabled: enabled =>
						agentHostRef.current.setAlertsEnabled(enabled),
					stopWorkflow: () => agentHostRef.current.stopWorkflow(),
					getTimerSnapshot: () => agentHostRef.current.getTimerSnapshot(),
					onEvent: event => agentHostRef.current.onEvent?.(event),
				},
			}),
		[store],
	);

	// Kick off `llama serve` readiness in the background on mount and tear down both processes on unmount.
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	// Kick off `llama serve` readiness in the background on mount and tear down both processes on unmount.
	useEffect(() => {
		let active = true;
		void llamaServer.ensureReady().then(result => {
			// Skip printing here if a submitted message is already awaiting ensureReady() and will report it.
			if (!active || result.ok || agentBusyRef.current) return;
			onMessageRef.current(result.message);
		});
		return () => {
			active = false;
			agent.dispose?.();
			llamaServer.stop();
		};
	}, [agent, llamaServer]);

	const sendMessage = async (prompt: string) => {
		if (agentBusyRef.current) {
			onMessageRef.current('Still waiting on the agent response.');
			return;
		}
		agentBusyRef.current = true;
		setAgentBusy(true);
		try {
			const ready = await llamaServer.ensureReady();
			if (!ready.ok) {
				onMessageRef.current(ready.message);
				return;
			}
			const result = await agent.send(prompt);
			onMessageRef.current(result.ok ? result.value : result.message);
		} finally {
			agentBusyRef.current = false;
			if (mountedRef.current) setAgentBusy(false);
		}
	};

	return {agentBusy, sendMessage};
}
