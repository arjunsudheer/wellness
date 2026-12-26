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
 Manages the `llama serve` lifecycle, sandboxed LangChain agent instance,
 busy state, and serialized message dispatch.
 */
export function useAgentSession({host, onMessage}: UseAgentSessionOptions) {
	const [agentBusy, setAgentBusy] = useState(false);
	// Ref mirror prevents overlapping `sendMessage` calls during the same tick before `agentBusy` re-renders.
	const agentBusyRef = useRef(false);
	const mountedRef = useRef(true);
	// Delegate through refs so the agent (and its Docker sandbox) is created once per `store`.
	const agentHostRef = useRef<WorkflowAgentHost>(host);
	const onMessageRef = useRef(onMessage);
	useEffect(() => {
		agentHostRef.current = host;
		onMessageRef.current = onMessage;
	}, [host, onMessage]);

	const {store} = host;
	const llamaServer = useMemo(() => createLlamaServeManager(), []);
	const agentRef = useRef<
		ReturnType<typeof createSandboxedTimeboxAgent> | undefined
	>(undefined);

	// Track mount lifetime so in-flight agent replies do not call state setters after unmount.
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	// Create the agent, start `llama serve` eagerly on mount, and tear down both on unmount.
	useEffect(() => {
		const agent = createSandboxedTimeboxAgent({
			host: {
				store,
				startWorkflow: async name => agentHostRef.current.startWorkflow(name),
				setAlertsEnabled: isEnabled =>
					agentHostRef.current.setAlertsEnabled(isEnabled),
				stopWorkflow: () => agentHostRef.current.stopWorkflow(),
				getTimerSnapshot: () => agentHostRef.current.getTimerSnapshot(),
			},
		});
		agentRef.current = agent;
		void llamaServer.ensureReady().then(result => {
			// Skip printing here if a submitted message is already awaiting ensureReady() and will report it.
			if (!mountedRef.current || result.ok || agentBusyRef.current) {
				return;
			}

			onMessageRef.current(result.message);
		});
		return () => {
			agent.dispose?.();
			agentRef.current = undefined;
			llamaServer.stop();
		};
	}, [store, llamaServer]);

	const sendMessage = async (prompt: string) => {
		if (agentBusyRef.current) {
			if (mountedRef.current) {
				onMessageRef.current('Still waiting on the agent response.');
			}

			return;
		}

		const agent = agentRef.current;
		if (!agent) {
			if (mountedRef.current) {
				onMessageRef.current('Agent is not ready.');
			}

			return;
		}

		agentBusyRef.current = true;
		setAgentBusy(true);
		try {
			const ready = await llamaServer.ensureReady();
			if (!ready.ok) {
				if (mountedRef.current) {
					onMessageRef.current(ready.message);
				}

				return;
			}

			const result = await agent.send(prompt);
			if (mountedRef.current) {
				onMessageRef.current(result.ok ? result.value : result.message);
			}
		} finally {
			agentBusyRef.current = false;
			if (mountedRef.current) {
				setAgentBusy(false);
			}
		}
	};

	return {agentBusy, sendMessage};
}
