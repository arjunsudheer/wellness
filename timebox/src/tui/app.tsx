import process from 'node:process';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type SetStateAction,
} from 'react';
import {Box, useApp, useInput, useWindowSize} from 'ink';
import {
	createFileLogger,
	createTimeboxCore,
	defaultWorkflowsDirectory,
	WORKFLOW_RUNNING_STORE_ERROR,
	type RunnerStatus,
} from '../core/index.js';
import {
	completeCommand,
	completeWorkflow,
	parseCompletionTarget,
} from './autocomplete.js';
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
import {
	remainingWholeMinutes,
	STATUS_NOTICE_DURATION_MS,
	StatusBar,
} from './status-bar.js';

const INITIAL_STATUS: RunnerStatus = {
	workflow: '',
	remainingSeconds: 0,
	alertsEnabled: true,
	running: false,
};

/**
 Renders the full-screen Timebox interface and routes slash commands to `core/`.
 Polls `core/` for timer updates only while a workflow is running.
 */
export default function App() {
	const {exit} = useApp();
	const size = useWindowSize();
	const [input, setInput] = useState('');
	const [messages, setMessages] = useState<Message[]>([]);
	const [activeCreateSession, setActiveCreateSession] =
		useState<CreateSession>();
	const [status, setStatus] = useState<RunnerStatus>(INITIAL_STATUS);
	const [statusNotice, setStatusNotice] = useState<string>();
	const nextIdRef = useRef(1);
	const mountedRef = useRef(true);
	const latestInputRef = useRef('');
	const tabRequestIdRef = useRef(0);
	const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
		undefined,
	);
	const onEventRef = useRef<(message: string) => void>(() => {
		// Assigned after message helpers are initialized.
	});

	const logger = useMemo(() => createFileLogger(), []);
	const {store, runner} = useMemo(
		() => createTimeboxCore(defaultWorkflowsDirectory(), {logger}),
		[logger],
	);

	// Track mount lifetime and wire clean teardown on unmount / quit.
	useEffect(() => {
		mountedRef.current = true;
		runner.bindEventHandler(message => {
			onEventRef.current(message);
		});
		return () => {
			mountedRef.current = false;
			if (noticeTimerRef.current !== undefined) {
				clearTimeout(noticeTimerRef.current);
				noticeTimerRef.current = undefined;
			}

			runner.quit();
		};
	}, [runner]);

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
			syncStatus();
			if (wasEnded) {
				void appendStatusMessage(message);
			} else {
				respond(message);
			}
		};
	}, [runner, syncStatus, appendStatusMessage, respond]);

	// Populate the initial status message once on mount.
	useEffect(() => {
		void appendStatusMessage(
			'Welcome to Timebox! Type /help for available commands.',
		);
	}, [appendStatusMessage]);

	const finishCreate = async (session: CreateSession) => {
		const inputResult = createSessionToInput(session);
		if (!inputResult.ok) {
			respond(inputResult.message);
			if (mountedRef.current) {
				setActiveCreateSession(undefined);
			}

			return;
		}

		const result = await store.create(inputResult.value);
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
		if (mountedRef.current) {
			setActiveCreateSession(next);
		}

		respond(`${CREATE_PROMPTS[next.index]?.prompt} (or /cancel):`);
	};

	const clearStatusNotice = useCallback(() => {
		if (noticeTimerRef.current !== undefined) {
			clearTimeout(noticeTimerRef.current);
			noticeTimerRef.current = undefined;
		}

		setStatusNotice(undefined);
	}, []);

	const showStatusNotice = useCallback((message: string) => {
		if (!mountedRef.current) {
			return;
		}

		if (noticeTimerRef.current !== undefined) {
			clearTimeout(noticeTimerRef.current);
		}

		setStatusNotice(message);
		noticeTimerRef.current = setTimeout(() => {
			noticeTimerRef.current = undefined;
			if (mountedRef.current) {
				setStatusNotice(undefined);
			}
		}, STATUS_NOTICE_DURATION_MS);
	}, []);

	const handleInputChange = useCallback((update: SetStateAction<string>) => {
		tabRequestIdRef.current += 1;
		if (typeof update === 'function') {
			setInput(previous => {
				const next = update(previous);
				latestInputRef.current = next;
				return next;
			});
			return;
		}

		latestInputRef.current = update;
		setInput(update);
	}, []);

	const handleTab = useCallback(
		(currentValue: string) => {
			const requestId = tabRequestIdRef.current + 1;
			tabRequestIdRef.current = requestId;
			latestInputRef.current = currentValue;

			const target = parseCompletionTarget(
				currentValue,
				activeCreateSession !== undefined,
			);
			if (target.kind === 'none') {
				return;
			}

			if (target.kind === 'command') {
				const resolution = completeCommand(
					target.rawPrefix,
					target.prefix,
					activeCreateSession !== undefined,
				);
				if (resolution.kind === 'match') {
					clearStatusNotice();
					latestInputRef.current = resolution.value;
					setInput(resolution.value);
				} else if (resolution.kind === 'unknown') {
					showStatusNotice(resolution.message);
				}

				return;
			}

			if (runner.getStatus().running) {
				showStatusNotice(WORKFLOW_RUNNING_STORE_ERROR);
				return;
			}

			void store.show().then(result => {
				if (
					!mountedRef.current ||
					tabRequestIdRef.current !== requestId ||
					latestInputRef.current !== currentValue
				) {
					return;
				}

				if (!result.ok) {
					showStatusNotice(result.message);
					return;
				}

				const resolution = completeWorkflow(
					target.command,
					target.rawPrefix,
					target.prefix,
					result.value.map(workflow => workflow.name),
				);
				if (resolution.kind === 'match') {
					clearStatusNotice();
					latestInputRef.current = resolution.value;
					setInput(resolution.value);
				} else if (resolution.kind === 'unknown') {
					showStatusNotice(resolution.message);
				}
			});
		},
		[activeCreateSession, clearStatusNotice, runner, showStatusNotice, store],
	);

	const submit = async (raw: string) => {
		tabRequestIdRef.current += 1;
		latestInputRef.current = '';
		const command = raw.trim();
		if (activeCreateSession) {
			addMessage('you', command === '' ? '(empty)' : command);
			if (command === '/cancel') {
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

		await handleSlashCommand(command, {
			store,
			runner,
			respond,
			startCreate() {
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

		runner.quit();
		exit();
	});

	// Reserve 5 rows for fixed chrome: 1-row divider + 1-row status bar + 3-row bordered input box.
	const viewportHeight = Math.max(3, size.rows - 5);
	const placeholder = activeCreateSession
		? `Answer: ${CREATE_PROMPTS[activeCreateSession.index]?.prompt} (or /cancel)`
		: 'Type a /command';

	return (
		<Box flexDirection="column" width={size.columns} height={size.rows}>
			<MessageBox
				messages={messages}
				columns={size.columns}
				viewportHeight={viewportHeight}
				allowHomeEndScroll={input === ''}
			/>
			<StatusBar status={status} notice={statusNotice} />
			<InputBox
				value={input}
				placeholder={placeholder}
				onChange={handleInputChange}
				onSubmit={submitted => {
					void submit(submitted);
				}}
				onTab={handleTab}
			/>
		</Box>
	);
}
