import {homedir} from 'node:os';
import path from 'node:path';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Box, useApp, useInput, useWindowSize} from 'ink';
import {WorkflowStore} from '../core/index.js';
import {handleSlashCommand, loadStatusMessage} from './commands.js';
import {InputBox} from './input-box.js';
import {MessageBox, type Message} from './message-box.js';
import {StatusBar} from './status-bar.js';
import {useAgentSession} from './use-agent-session.js';
import {useWorkflowState} from './use-workflow-state.js';
import {
	applyCreatePromptAnswer,
	CREATE_PROMPTS,
	createInitialCreateSession,
	createSessionToInput,
	type CreateSession,
} from './workflow-prompts.js';

/**
 * Renders the full-screen Timebox interface and dispatches interactive commands.
 *
 * Layout (top to bottom inside a fixed terminal-sized column):
 * - `MessageBox`: flexible transcript viewport + 1-col scrollbar + 1-row divider (5 rows reserved below/within chrome)
 * - `StatusBar`: 1-row readout for workflow, agent, timer, and alert state
 * - `InputBox`: 3-row rounded-border command field
 *
 * Keyboard input is split across three non-overlapping `useInput` handlers:
 * `App` handles `Ctrl+C`, `MessageBox` handles scroll keys, and `InputBox` handles text entry.
 * @returns The Ink layout containing the transcript, status bar, and command field.
 */
export default function App() {
	const {exit} = useApp();
	const size = useWindowSize();
	const [input, setInput] = useState('');
	const [messages, setMessages] = useState<Message[]>([]);
	const [createSession, setCreateSession] = useState<CreateSession>();
	const nextId = useRef(1);
	const mountedRef = useRef(true);
	// Created at the root so the status loader, workflow runner, agent host, and slash commands share one store instance.
	const store = useMemo(() => {
		const directory =
			process.env['TIMEBOX_DATA_DIR'] ??
			path.join(homedir(), '.timebox', 'workflows');
		return new WorkflowStore(directory);
	}, []);

	// Guards async callbacks (store reads, timer completion, agent replies) from updating state after unmount.
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	// Enable xterm alternate scroll mode so mouse-wheel events arrive as Up/Down arrows in the alternate screen.
	useEffect(() => {
		if (!process.stdout.isTTY) return;
		process.stdout.write('\u001B[?1007h');
		return () => {
			process.stdout.write('\u001B[?1007l');
		};
	}, []);

	const addMessage = useCallback(
		(
			role: Message['role'],
			text: string,
			boldLineNumbers?: ReadonlySet<number>,
		) => {
			if (!mountedRef.current) return;
			setMessages(previous => [
				...previous,
				{
					id: nextId.current++,
					role,
					text,
					...(boldLineNumbers ? {boldLineNumbers} : {}),
				},
			]);
		},
		[],
	);
	const respond = useCallback(
		(text: string, boldLineNumbers?: ReadonlySet<number>) =>
			addMessage('timebox', text, boldLineNumbers),
		[addMessage],
	);
	const respondAgent = useCallback(
		(text: string) => addMessage('agent', text),
		[addMessage],
	);

	// Append the status summary without clearing prior transcript messages or active input drafts.
	const appendStatusMessage = useCallback(
		async (prefix?: string) => {
			const statusMessage = await loadStatusMessage(store);
			if (!mountedRef.current) return;
			const appended: Message[] = [];
			if (prefix) {
				appended.push({
					id: nextId.current++,
					role: 'timebox',
					text: prefix,
				});
			}
			appended.push({
				id: nextId.current++,
				role: 'timebox',
				text: statusMessage.text,
				...(statusMessage.boldLineNumbers
					? {boldLineNumbers: statusMessage.boldLineNumbers}
					: {}),
			});
			setMessages(previous => [...previous, ...appended]);
		},
		[store],
	);

	// `useWorkflowState` owns the timer and runner; callbacks append alerts and status updates to the transcript.
	const {
		timerSnapshot,
		startWorkflow,
		setAlertsEnabled,
		stopWorkflow,
		getTimerSnapshot,
	} = useWorkflowState({
		store,
		onAlert: respond,
		onWorkflowEnded: message => appendStatusMessage(message),
	});

	// `useAgentSession` manages the local `llama serve` process and sandboxed Docker agent worker.
	const {agentBusy, sendMessage} = useAgentSession({
		host: {
			store,
			startWorkflow,
			setAlertsEnabled,
			stopWorkflow,
			getTimerSnapshot,
		},
		onMessage: respondAgent,
	});

	// Populate the initial status message once on mount.
	useEffect(() => {
		void appendStatusMessage(
			'Welcome to Timebox! Type /help for commands, or send a message to the agent.',
		);
	}, [appendStatusMessage]);

	const finishCreate = async (session: CreateSession) => {
		const inputResult = createSessionToInput(session);
		if (!inputResult.ok) {
			respond(inputResult.message);
			if (mountedRef.current) setCreateSession(undefined);
			return;
		}
		const result = await store.create(inputResult.value);
		if (!result.ok) respond(result.message);
		else respond(`Workflow created: ${result.value.name}`);
		if (mountedRef.current) setCreateSession(undefined);
	};

	const submitCreateAnswer = async (answer: string) => {
		if (!createSession) return;
		const step = CREATE_PROMPTS[createSession.index];
		const updated = applyCreatePromptAnswer(createSession, answer);
		if (!updated.ok) {
			respond(`Invalid ${step?.label ?? 'answer'}: ${updated.message} Try again.`);
			return;
		}
		if (createSession.index === 0 && updated.value.name) {
			const existing = await store.exists(updated.value.name);
			if (!existing.ok) {
				respond(existing.message);
				return;
			}
			if (existing.value) {
				respond(
					`Invalid workflow name: Workflow '${updated.value.name}' already exists. Try again.`,
				);
				return;
			}
		}
		if (createSession.index + 1 >= CREATE_PROMPTS.length) {
			void finishCreate(updated.value);
			return;
		}
		const next: CreateSession = {
			...updated.value,
			index: createSession.index + 1,
		};
		if (mountedRef.current) setCreateSession(next);
		respond(`${CREATE_PROMPTS[next.index]?.prompt} (or /cancel):`);
	};

	const submit = async (raw: string) => {
		const command = raw.trim();
		if (createSession) {
			addMessage('you', command || '(empty)');
			if (command === '/cancel') {
				setCreateSession(undefined);
				respond('Workflow creation cancelled.');
			} else {
				void submitCreateAnswer(command);
			}
			return;
		}
		if (!command) return;
		addMessage('you', command);

		if (!command.startsWith('/')) {
			await sendMessage(command);
			return;
		}

		await handleSlashCommand(command, {
			store,
			respond,
			startCreate: () => setCreateSession(createInitialCreateSession()),
			startWorkflow,
			setAlertsEnabled,
			stopWorkflow,
			exit,
		});
	};

	useInput((character, key) => {
		if (key.ctrl && character === 'c') {
			exit();
		}
	});

	// Reserve 5 rows for fixed chrome: 1-row divider + 1-row status bar + 3-row bordered input box.
	const viewportHeight = Math.max(3, size.rows - 5);
	const placeholder = createSession
		? `Answer: ${CREATE_PROMPTS[createSession.index]?.prompt} (or /cancel)`
		: agentBusy
			? 'Agent is thinking...'
			: 'Message or /command';

	return (
		<Box flexDirection="column" width={size.columns} height={size.rows}>
			{/* Transcript viewport fills remaining height; scrollbar and divider live inside MessageBox. */}
			<MessageBox
				messages={messages}
				columns={size.columns}
				viewportHeight={viewportHeight}
				allowHomeEndScroll={!input}
			/>
			<StatusBar agentBusy={agentBusy} timerSnapshot={timerSnapshot} />
			<InputBox
				value={input}
				placeholder={placeholder}
				onChange={setInput}
				onSubmit={submitted => {
					void submit(submitted);
				}}
			/>
		</Box>
	);
}
