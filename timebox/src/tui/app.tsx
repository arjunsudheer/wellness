import process from 'node:process';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Box, useApp, useInput, useWindowSize} from 'ink';
import {createTimeboxAgentSession} from '../agent/index.js';
import {
	createFileLogger,
	createTimeboxCore,
	defaultWorkflowsDirectory,
	type RunnerStatus,
	type TimeboxLogger,
} from '../core/index.js';
import {handleSlashCommand, loadStatusMessage} from './commands.js';
import {
	applyCreatePromptAnswer,
	CREATE_PROMPTS,
	createInitialCreateSession,
	createSessionToInput,
	type CreateSession,
} from './create-prompts.js';
import {InputBox} from './input-box.js';
import {MessageBox, type Message} from './message-box.js';
import {remainingWholeMinutes, StatusBar} from './status-bar.js';

const INITIAL_STATUS: RunnerStatus = {
	workflow: '',
	remainingSeconds: 0,
	alertsEnabled: true,
	running: false,
};

export type AppProps = {
	logger?: TimeboxLogger;
};

/**
 Renders the full-screen Timebox interface and routes input to `core/` (slash commands)
 or `agent/` (plaintext messages).
 Polls `core/` for timer updates only while a workflow is running.
 */
export default function App({logger: injectedLogger}: AppProps = {}) {
	const {exit} = useApp();
	const size = useWindowSize();
	const [input, setInput] = useState('');
	const [messages, setMessages] = useState<Message[]>([]);
	const [activeCreateSession, setActiveCreateSession] =
		useState<CreateSession>();
	const [agentBusy, setAgentBusy] = useState(false);
	const [status, setStatus] = useState<RunnerStatus>(INITIAL_STATUS);
	const nextIdRef = useRef(1);
	const mountedRef = useRef(true);
	const onEventRef = useRef<(message: string) => void>(() => {
		// Assigned after message helpers are initialized.
	});

	const logger = useMemo(
		() => injectedLogger ?? createFileLogger(),
		[injectedLogger],
	);
	const {store, runner} = useMemo(
		() => createTimeboxCore(defaultWorkflowsDirectory(), {logger}),
		[logger],
	);
	const agent = useMemo(
		() => createTimeboxAgentSession({store, runner, logger}),
		[store, runner, logger],
	);

	// Track mount lifetime and wire clean teardown on unmount / quit.
	useEffect(() => {
		mountedRef.current = true;
		logger.info('frontend', 'app.start', {
			columns: process.stdout.columns,
			rows: process.stdout.rows,
		});
		runner.bindEventHandler(message => {
			onEventRef.current(message);
		});
		runner.bindQuitHandler(() => {
			agent.dispose();
		});
		return () => {
			mountedRef.current = false;
			logger.info('frontend', 'app.exit', {reason: 'unmount'});
			runner.quit();
		};
	}, [logger, runner, agent]);

	// Enable xterm alternate scroll mode so mouse-wheel events arrive as Up/Down arrows in the alternate screen.
	useEffect(() => {
		if (!process.stdout.isTTY) {
			return;
		}

		process.stdout.write('\u{1B}[?1007h');
		return () => {
			process.stdout.write('\u{1B}[?1007l');
		};
	}, []);

	const syncStatus = useCallback(() => {
		if (!mountedRef.current) {
			return;
		}

		const next = runner.getStatus();
		setStatus(previous => {
			if (
				previous.running === next.running &&
				previous.workflow === next.workflow &&
				previous.alertsEnabled === next.alertsEnabled &&
				remainingWholeMinutes(previous.remainingSeconds) ===
					remainingWholeMinutes(next.remainingSeconds)
			) {
				return previous;
			}

			return next;
		});
	}, [runner]);

	// Poll `core/` only while a workflow is running to avoid wasting CPU cycles when idle.
	useEffect(() => {
		if (!status.running) {
			return;
		}

		const timer = setInterval(syncStatus, 1000);
		return () => {
			clearInterval(timer);
		};
	}, [status.running, syncStatus]);

	const addMessage = useCallback(
		(
			role: Message['role'],
			text: string,
			boldLineNumbers?: ReadonlySet<number>,
		) => {
			if (!mountedRef.current) {
				return;
			}

			setMessages(previous => [
				...previous,
				{
					id: nextIdRef.current++,
					role,
					text,
					...(boldLineNumbers && {boldLineNumbers}),
				},
			]);
		},
		[],
	);

	const respond = useCallback(
		(text: string, boldLineNumbers?: ReadonlySet<number>) => {
			addMessage('timebox', text, boldLineNumbers);
		},
		[addMessage],
	);

	const respondAgent = useCallback(
		(text: string) => {
			addMessage('agent', text);
		},
		[addMessage],
	);

	const appendStatusMessage = useCallback(
		async (prefix?: string) => {
			const statusMessage = await loadStatusMessage(store);
			if (!mountedRef.current) {
				return;
			}

			const appended: Message[] = [];
			if (prefix !== undefined && prefix !== '') {
				appended.push({
					id: nextIdRef.current++,
					role: 'timebox',
					text: prefix,
				});
			}

			appended.push({
				id: nextIdRef.current++,
				role: 'timebox',
				text: statusMessage.text,
				...(statusMessage.boldLineNumbers && {
					boldLineNumbers: statusMessage.boldLineNumbers,
				}),
			});
			setMessages(previous => [...previous, ...appended]);
		},
		[store],
	);

	// Connect runner announcements (thresholds, completion, stop, launch errors) to the transcript and status bar.
	useEffect(() => {
		onEventRef.current = message => {
			const wasEnded = !runner.getStatus().running;
			logger.info('frontend', 'runner.event', {
				message,
				running: !wasEnded,
			});
			syncStatus();
			if (wasEnded) {
				void appendStatusMessage(message);
			} else {
				respond(message);
			}
		};
	}, [logger, runner, syncStatus, appendStatusMessage, respond]);

	// Populate the initial status message once on mount.
	useEffect(() => {
		void appendStatusMessage(
			'Welcome to Timebox! Type /help for commands, or send a message to the agent.',
		);
	}, [appendStatusMessage]);

	const finishCreate = async (session: CreateSession) => {
		const inputResult = createSessionToInput(session);
		if (!inputResult.ok) {
			logger.error('frontend', 'create_wizard.failed', {
				error: inputResult.message,
			});
			respond(inputResult.message);
			if (mountedRef.current) {
				setActiveCreateSession(undefined);
			}

			return;
		}

		const result = await store.create(inputResult.value);
		if (result.ok) {
			logger.info('frontend', 'create_wizard.complete', {
				name: result.value.name,
			});
		} else {
			logger.error('frontend', 'create_wizard.failed', {
				name: inputResult.value.name,
				error: result.message,
			});
		}

		respond(
			result.ok ? `Workflow created: ${result.value.name}` : result.message,
		);
		if (mountedRef.current) {
			setActiveCreateSession(undefined);
		}
	};

	const submitCreateAnswer = async (answer: string) => {
		if (!activeCreateSession) {
			return;
		}

		const step = CREATE_PROMPTS[activeCreateSession.index];
		const updated = applyCreatePromptAnswer(activeCreateSession, answer);
		if (!updated.ok) {
			logger.error('frontend', 'create_wizard.invalid', {
				step: step?.label ?? 'answer',
				error: updated.message,
			});
			respond(
				`Invalid ${step?.label ?? 'answer'}: ${updated.message} Try again.`,
			);
			return;
		}

		if (
			activeCreateSession.index === 0 &&
			updated.value.name !== undefined &&
			updated.value.name !== ''
		) {
			const existing = await store.show();
			if (
				existing.ok &&
				existing.value.some(workflow => workflow.name === updated.value.name)
			) {
				logger.error('frontend', 'create_wizard.invalid', {
					step: 'workflow name',
					error: `Workflow '${updated.value.name}' already exists.`,
				});
				respond(
					`Invalid workflow name: Workflow '${updated.value.name}' already exists. Try again.`,
				);
				return;
			}
		}

		if (activeCreateSession.index + 1 >= CREATE_PROMPTS.length) {
			void finishCreate(updated.value);
			return;
		}

		const next: CreateSession = {
			...updated.value,
			index: activeCreateSession.index + 1,
		};
		logger.info('frontend', 'create_wizard.step', {
			step: CREATE_PROMPTS[next.index]?.label ?? String(next.index),
		});
		if (mountedRef.current) {
			setActiveCreateSession(next);
		}

		respond(`${CREATE_PROMPTS[next.index]?.prompt} (or /cancel):`);
	};

	const submit = async (raw: string) => {
		const command = raw.trim();
		if (activeCreateSession) {
			addMessage('you', command === '' ? '(empty)' : command);
			if (command === '/cancel') {
				logger.info('frontend', 'create_wizard.cancel');
				setActiveCreateSession(undefined);
				respond('Workflow creation cancelled.');
			} else {
				void submitCreateAnswer(command);
			}

			return;
		}

		if (command === '') {
			return;
		}

		addMessage('you', command);

		if (!command.startsWith('/')) {
			setAgentBusy(true);
			const startedAt = Date.now();
			logger.info('frontend', 'agent.submit', {promptChars: command.length});
			try {
				const result = await agent.promptAgent(command);
				const durationMs = Date.now() - startedAt;
				if (result.ok) {
					logger.info('frontend', 'agent.reply', {
						durationMs,
						responseChars: result.value.length,
					});
				} else {
					logger.error('frontend', 'agent.failed', {
						durationMs,
						error: result.message,
					});
				}

				respondAgent(result.ok ? result.value : result.message);
			} finally {
				if (mountedRef.current) {
					setAgentBusy(false);
				}

				syncStatus();
			}

			return;
		}

		await handleSlashCommand(command, {
			store,
			runner,
			logger,
			respond,
			startCreate() {
				logger.info('frontend', 'create_wizard.start');
				setActiveCreateSession(createInitialCreateSession());
			},
			exit,
		});
		syncStatus();
	};

	useInput((character, key) => {
		if (!(character === 'c' && key.ctrl)) {
			return;
		}

		logger.info('frontend', 'app.exit', {reason: 'ctrl_c'});
		runner.quit();
		exit();
	});

	// Reserve 5 rows for fixed chrome: 1-row divider + 1-row status bar + 3-row bordered input box.
	const viewportHeight = Math.max(3, size.rows - 5);
	const placeholder = activeCreateSession
		? `Answer: ${CREATE_PROMPTS[activeCreateSession.index]?.prompt} (or /cancel)`
		: agentBusy
			? 'Agent is thinking...'
			: 'Message or /command';

	return (
		<Box flexDirection="column" width={size.columns} height={size.rows}>
			<MessageBox
				messages={messages}
				columns={size.columns}
				viewportHeight={viewportHeight}
				allowHomeEndScroll={input === ''}
			/>
			<StatusBar agentBusy={agentBusy} status={status} />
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
