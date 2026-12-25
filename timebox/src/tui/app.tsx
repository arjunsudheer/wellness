import {homedir} from 'node:os';
import path from 'node:path';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Box, Text, useApp, useInput} from 'ink';
import {
	parseSpaceDelimitedList,
	runWorkflow,
	SystemActionExecutor,
	WorkflowClock,
	WorkflowStore,
	type TimerSnapshot,
	type Workflow,
} from '../core/index.js';
import {
	createLlamaServeManager,
	createSandboxedTimeboxAgent,
	type WorkflowAgentHost,
} from '../agent/index.js';
import {formatWorkflow} from './workflow-format.js';
import {validateCreatePromptAnswer} from './workflow-prompts.js';
import {failure, success, type Result} from '../core/result.js';

export type Message = {
	id: number;
	role: 'you' | 'timebox' | 'agent';
	text: string;
	boldLines?: ReadonlySet<string>;
};
type CreateSession = {values: string[]; index: number};

const HELP_SECTION_TITLES = new Set([
	'Workflows:',
	'While a workflow is running:',
	'Editing workflows:',
	'Other:',
]);
const STATUS_SECTION_TITLES = new Set(['Run today:', 'Not run yet:']);

const CREATE_PROMPTS = [
	'Workflow name',
	'Time in minutes',
	'Apps (space separated)',
	'Web URLs (space separated)',
	'Files (quote paths with spaces)',
];

/**
 * Renders the full-screen Timebox interface and dispatches interactive commands.
 * @returns The Ink layout containing the transcript, status bar, and command field.
 */
export default function App() {
	const {exit} = useApp();
	const [size, setSize] = useState({
		columns: process.stdout.columns ?? 80,
		rows: process.stdout.rows ?? 24,
	});
	const [input, setInput] = useState('');
	const [messages, setMessages] = useState<Message[]>([]);
	const [scrollOffset, setScrollOffset] = useState(0);
	const [createSession, setCreateSession] = useState<CreateSession>();
	const [runningWorkflowName, setRunningWorkflowName] = useState('');
	const [agentBusy, setAgentBusy] = useState(false);
	const [timerSnapshot, setTimerSnapshot] = useState<TimerSnapshot>({
		workflow: '',
		remainingSeconds: 0,
		muted: false,
		running: false,
	});
	const nextId = useRef(1);
	const runningWorkflowRef = useRef('');
	const agentBusyRef = useRef(false);
	const mountedRef = useRef(true);
	const timer = useMemo(
		() =>
			new WorkflowClock(text => {
				if (!mountedRef.current) return;
				setMessages(previous => [
					...previous,
					{id: nextId.current++, role: 'timebox', text},
				]);
				setScrollOffset(0);
			}),
		[],
	);
	const store = useMemo(() => {
		const directory =
			process.env['TIMEBOX_DATA_DIR'] ??
			path.join(homedir(), '.timebox', 'workflows');
		return new WorkflowStore(directory);
	}, []);
	const actions = useMemo(() => new SystemActionExecutor(), []);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	useEffect(() => {
		const resize = () =>
			setSize({
				columns: process.stdout.columns ?? 80,
				rows: process.stdout.rows ?? 24,
			});
		process.stdout.on('resize', resize);
		return () => {
			process.stdout.off('resize', resize);
		};
	}, []);

	useEffect(() => {
		if (!process.stdout.isTTY) return;
		process.stdout.write('\u001B[?1007h');
		return () => {
			process.stdout.write('\u001B[?1007l');
		};
	}, []);

	useEffect(() => {
		setTimerSnapshot(timer.getSnapshot());
	}, [timer]);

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

	const syncTimerSnapshot = () => {
		const snapshot = timer.getSnapshot();
		setTimerSnapshot(previous =>
			snapshot.running || !runningWorkflowRef.current
				? snapshot
				: {...previous, muted: snapshot.muted},
		);
	};

	const addMessage = useCallback(
		(role: Message['role'], text: string, boldLines?: ReadonlySet<string>) => {
			if (!mountedRef.current) return;
			setMessages(previous => [
				...previous,
				{id: nextId.current++, role, text, ...(boldLines ? {boldLines} : {})},
			]);
			setScrollOffset(0);
		},
		[],
	);
	const respond = useCallback(
		(text: string, boldLines?: ReadonlySet<string>) =>
			addMessage('timebox', text, boldLines),
		[addMessage],
	);
	const respondAgent = useCallback(
		(text: string) => addMessage('agent', text),
		[addMessage],
	);

	/** Reads workflow completion status from disk and replaces the transcript with it. */
	const showStatusScreen = useCallback(
		async (prefix?: string, clearInput = false) => {
			const statusMessage = await loadStatusMessage(store);
			if (!mountedRef.current) return;
			const nextMessages: Message[] = [];
			if (prefix) {
				nextMessages.push({
					id: nextId.current++,
					role: 'timebox',
					text: prefix,
				});
			}
			nextMessages.push({
				id: nextId.current++,
				role: 'timebox',
				text: statusMessage.text,
				...(statusMessage.boldLines
					? {boldLines: statusMessage.boldLines}
					: {}),
			});
			setMessages(nextMessages);
			setScrollOffset(0);
			if (clearInput) setInput('');
		},
		[store],
	);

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
					await showStatusScreen(`Timer finished for ${workflow.name}.`, true);
				} else if (result.message === 'Workflow stopped by user.') {
					await showStatusScreen(
						`Stopped ${workflow.name}. Marked complete for today.`,
						true,
					);
				} else {
					await showStatusScreen(result.message, true);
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

	const stopActiveWorkflow = (): Result<TimerSnapshot> => {
		const stopped = timer.stop();
		const snapshot = timer.getSnapshot();
		if (mountedRef.current) setTimerSnapshot(snapshot);
		return stopped.ok ? success(snapshot) : stopped;
	};

	const currentAgentHost: WorkflowAgentHost = {
		store,
		startWorkflow,
		setAlertsEnabled,
		stopWorkflow: stopActiveWorkflow,
		getTimerSnapshot: () => timer.getSnapshot(),
	};
	const agentHostRef = useRef<WorkflowAgentHost>(currentAgentHost);
	agentHostRef.current = currentAgentHost;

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

	useEffect(() => {
		void showStatusScreen(
			'Welcome to Timebox! Type /help for commands, or send a message to the agent.',
		);
	}, [showStatusScreen]);

	useEffect(() => {
		let active = true;
		void llamaServer.ensureReady().then(result => {
			// Skip printing here if a submitted message is already awaiting ensureReady() and will report it.
			if (!active || result.ok || agentBusyRef.current) return;
			respondAgent(result.message);
		});
		return () => {
			active = false;
			agent.dispose?.();
			llamaServer.stop();
		};
	}, [agent, llamaServer, respondAgent]);

	/**
	 * Persists a fully collected `/create` prompt session.
	 * @param session Validated answers for the active create sequence.
	 */
	const finishCreate = async (session: CreateSession) => {
		const lists = parsePromptLists(session.values, 2);
		if (!lists.ok) {
			respond(lists.message);
			setCreateSession(undefined);
			return;
		}
		const result = await store.create({
			name: session.values[0]!,
			durationMinutes: Number(session.values[1]),
			...lists.value,
		});
		if (!result.ok) respond(result.message);
		else respond(`Workflow created: ${result.value.name}`);
		setCreateSession(undefined);
	};

	/**
	 * Validates one `/create` prompt answer and advances only when it is valid.
	 * @param answer Raw value entered for the active prompt.
	 */
	const submitCreateAnswer = async (answer: string) => {
		if (!createSession) return;
		const validation = validateCreatePromptAnswer(createSession.index, answer);
		if (!validation.ok) {
			respond(
				`Invalid ${CREATE_PROMPTS[createSession.index]?.toLowerCase()}: ${validation.message} Try again.`,
			);
			return;
		}
		const accepted = validation.value;
		if (createSession.index === 0) {
			const existing = await store.exists(accepted);
			if (!existing.ok) {
				respond(existing.message);
				return;
			}
			if (existing.value) {
				respond(
					`Invalid workflow name: Workflow '${accepted}' already exists. Try again.`,
				);
				return;
			}
		}
		const values = [...createSession.values, accepted];
		if (createSession.index + 1 >= CREATE_PROMPTS.length) {
			void finishCreate({values, index: createSession.index});
			return;
		}
		const next = {values, index: createSession.index + 1};
		setCreateSession(next);
		respond(`${CREATE_PROMPTS[next.index]} (or /cancel):`);
	};

	/**
	 * Adds a submitted line to the transcript and handles a slash command or agent message.
	 * @param raw Raw text currently in the command field.
	 */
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
			if (agentBusyRef.current) {
				respondAgent('Still waiting on the agent response.');
				return;
			}
			agentBusyRef.current = true;
			setAgentBusy(true);
			try {
				const ready = await llamaServer.ensureReady();
				if (!ready.ok) {
					respondAgent(ready.message);
					return;
				}
				const result = await agent.send(command);
				respondAgent(result.ok ? result.value : result.message);
			} finally {
				agentBusyRef.current = false;
				if (mountedRef.current) setAgentBusy(false);
			}
			return;
		}

		const [name, ...args] = command.slice(1).split(/\s+/);
		const argument = args[0];
		switch (name?.toLowerCase()) {
			case 'help':
				respond(helpText(), HELP_SECTION_TITLES);
				break;
			case 'show': {
				const listed = argument ? undefined : await store.listNames();
				if (listed && !listed.ok) {
					respond(listed.message);
					break;
				}
				const names = argument ? [argument] : (listed?.value ?? []);
				if (!names.length) {
					respond('No workflows yet. Use /create to add one.');
					break;
				}
				const results = await Promise.all(
					names.map(workflowName => store.read(workflowName)),
				);
				const invalid = results.find(result => !result.ok);
				if (invalid && !invalid.ok) {
					respond(invalid.message);
					break;
				}
				const workflows = results.flatMap(result =>
					result.ok ? [result.value] : [],
				);
				if (argument) {
					respond(formatWorkflow(workflows[0]!));
				} else {
					respond(formatWorkflowList(workflows), STATUS_SECTION_TITLES);
				}
				break;
			}
			case 'create':
				setCreateSession({values: [], index: 0});
				respond(`${CREATE_PROMPTS[0]} (or /cancel):`);
				break;
			case 'delete': {
				if (!argument) {
					respond('Usage: /delete <workflow-name>');
					break;
				}
				const deleted = await store.delete(argument);
				respond(deleted.ok ? `Deleted workflow ${argument}.` : deleted.message);
				break;
			}
			case 'run': {
				if (!argument) {
					respond('Usage: /run <workflow-name>');
					break;
				}
				const started = await startWorkflow(argument);
				respond(
					started.ok
						? `Starting ${started.value.name}. Marked complete for today.`
						: started.message,
				);
				break;
			}
			case 'alerts': {
				const mode = argument?.toLowerCase();
				if (mode !== 'on' && mode !== 'off') {
					respond('Usage: /alerts <on|off>');
					break;
				}
				setAlertsEnabled(mode === 'on');
				respond(`Timer reminders turned ${mode}.`);
				break;
			}
			case 'stop': {
				const stopped = stopActiveWorkflow();
				if (!stopped.ok) respond(stopped.message);
				break;
			}
			case 'quit':
			case 'exit':
				exit();
				break;
			default:
				respond(
					`Unknown command: /${name ?? ''}. Type /help for available commands.`,
				);
		}
	};

	const width = Math.max(20, size.columns - 4);
	const viewportHeight = Math.max(3, size.rows - 5);
	const transcriptLines = buildTranscriptLines(messages, width);
	const maxScroll = Math.max(0, transcriptLines.length - viewportHeight);
	const clampedScrollOffset = Math.min(scrollOffset, maxScroll);
	const visibleLines = transcriptLines.slice(
		maxScroll - clampedScrollOffset,
		maxScroll - clampedScrollOffset + viewportHeight,
	);
	const scrollbar = computeScrollbar(
		transcriptLines.length,
		viewportHeight,
		clampedScrollOffset,
	);
	const workflowStatus =
		runningWorkflowName || timerSnapshot.workflow || 'idle';

	const scrollBy = (delta: number) => {
		setScrollOffset(offset =>
			Math.max(0, Math.min(maxScroll, Math.min(offset, maxScroll) + delta)),
		);
	};

	useInput((character, key) => {
		if (key.ctrl && character === 'c') {
			exit();
			return;
		}
		if (key.pageUp) {
			scrollBy(Math.max(1, viewportHeight - 1));
			return;
		}
		if (key.pageDown) {
			scrollBy(-Math.max(1, viewportHeight - 1));
			return;
		}
		if (key.upArrow) {
			scrollBy(1);
			return;
		}
		if (key.downArrow) {
			scrollBy(-1);
			return;
		}
		if (key.home && !input) {
			setScrollOffset(maxScroll);
			return;
		}
		if (key.end && !input) {
			setScrollOffset(0);
			return;
		}
		if (key.return) {
			const submitted = input;
			setInput('');
			void submit(submitted);
			return;
		}
		if (key.backspace || key.delete) {
			setInput(value => value.slice(0, -1));
			return;
		}
		if (!key.ctrl && !key.meta && character)
			setInput(value => value + character);
	});

	return (
		<Box flexDirection="column" width={size.columns} height={size.rows}>
			<Box flexDirection="row" flexGrow={1} paddingX={1} overflow="hidden">
				<Box flexDirection="column" flexGrow={1} overflow="hidden">
					{visibleLines.map(line => (
						<Text
							key={line.key}
							{...(line.role === 'you' ? {color: 'cyan'} : {})}
						>
							{line.first && (
								<Text
									bold
									{...(line.role === 'agent' ? {color: 'magenta'} : {})}
								>
									{roleLabel(line.role)}
								</Text>
							)}
							{line.bold ? <Text bold>{line.text}</Text> : (line.text || ' ')}
						</Text>
					))}
				</Box>
				<Box flexDirection="column" width={1} marginLeft={1} flexShrink={0}>
					{scrollbar &&
						Array.from({length: viewportHeight}, (_, row) => {
							const isThumb =
								row >= scrollbar.top && row < scrollbar.top + scrollbar.height;
							return (
								<Text key={row} color={isThumb ? 'cyan' : 'gray'}>
									{isThumb ? '┃' : '│'}
								</Text>
							);
						})}
				</Box>
			</Box>
			<Box paddingX={1} height={1} overflow="hidden">
				<Text color="gray">
					{buildDivider(size.columns, maxScroll, clampedScrollOffset)}
				</Text>
			</Box>
			<Box paddingX={1} justifyContent="space-between">
				<Text>
					WORKFLOW{' '}
					<Text color={workflowStatus === 'idle' ? 'gray' : 'cyan'}>
						{workflowStatus}
					</Text>
				</Text>
				<Text>
					AGENT{' '}
					<Text color={agentBusy ? 'magenta' : 'gray'}>
						{agentBusy ? 'thinking' : 'idle'}
					</Text>
				</Text>
				<Text>
					TIME{' '}
					<Text color="yellow">
						{timerSnapshot.running
							? formatMinutes(timerSnapshot.remainingSeconds)
							: '--'}
					</Text>
				</Text>
				<Text>
					ALERTS{' '}
					<Text color={timerSnapshot.muted ? 'red' : 'green'}>
						{timerSnapshot.muted ? 'off' : 'on'}
					</Text>
				</Text>
			</Box>
			<Box borderStyle="round" borderColor="gray" paddingX={1} height={3}>
				<Text color="green" bold>
					›{' '}
				</Text>
				<Text {...(input ? {} : {color: 'gray'})} wrap="truncate">
					{input ||
						(createSession
							? `Answer: ${CREATE_PROMPTS[createSession.index]} (or /cancel)`
							: agentBusy
								? 'Agent is thinking...'
								: 'Message or /command')}
				</Text>
				<Text color="gray">▌</Text>
			</Box>
		</Box>
	);
}

type TranscriptLine = {
	key: string;
	role: Message['role'];
	text: string;
	first: boolean;
	bold?: boolean;
};

/** Returns the transcript speaker prefix for a message role. */
function roleLabel(role: Message['role']): string {
	if (role === 'you') return 'you › ';
	if (role === 'agent') return 'agent › ';
	return 'timebox › ';
}

/**
 * Wraps transcript messages and appends a blank line after each `timebox` or `agent` response.
 */
export function buildTranscriptLines(
	messages: Message[],
	width: number,
): TranscriptLine[] {
	const lines: TranscriptLine[] = [];
	for (const message of messages) {
		lines.push(...wrapMessage(message, width));
		if (message.role === 'timebox' || message.role === 'agent') {
			lines.push({
				key: `gap-${message.id}`,
				role: 'timebox',
				text: ' ',
				first: false,
			});
		}
	}
	return lines;
}

/**
 * Wraps a transcript message to the available width while preserving its speaker label.
 * @param message Transcript entry to wrap.
 * @param width Available text columns.
 * @returns Display lines with stable keys and role metadata.
 */
export function wrapMessage(message: Message, width: number): TranscriptLine[] {
	const label = roleLabel(message.role);
	const textWidth = Math.max(8, width - label.length);
	const pieces = message.text.split('\n').flatMap(line => {
		const bold = Boolean(message.boldLines?.has(line));
		if (!line) return [{text: '', bold}];
		const result: Array<{text: string; bold: boolean}> = [];
		let current = '';
		for (const word of line.split(/\s+/)) {
			if (!word) continue;
			for (const chunk of splitLongWord(word, textWidth)) {
				if (current && current.length + chunk.length + 1 > textWidth) {
					result.push({text: current, bold});
					current = chunk;
				} else {
					current += `${current ? ' ' : ''}${chunk}`;
				}
			}
		}
		result.push({text: current, bold});
		return result;
	});
	return pieces.map((piece, index) => ({
		key: `${message.id}-${index}`,
		role: message.role,
		text: `${index === 0 ? '' : ' '.repeat(label.length)}${piece.text}`,
		first: index === 0,
		bold: piece.bold,
	}));
}

/** Breaks a single word that exceeds the available column width into line-sized chunks. */
function splitLongWord(word: string, width: number): string[] {
	if (word.length <= width) return [word];
	const chunks: string[] = [];
	for (let index = 0; index < word.length; index += width) {
		chunks.push(word.slice(index, index + width));
	}
	return chunks;
}

/**
 * Computes the thumb height and top row for a vertical scrollbar.
 * @param totalLines Total wrapped transcript lines.
 * @param viewportHeight Visible row count.
 * @param scrollOffset Lines scrolled up from the bottom (`0` is at the bottom).
 * @returns Thumb start row and height, or `undefined` when all content fits.
 */
export function computeScrollbar(
	totalLines: number,
	viewportHeight: number,
	scrollOffset: number,
): {top: number; height: number} | undefined {
	if (totalLines <= viewportHeight || viewportHeight <= 0) return undefined;
	const maxScroll = totalLines - viewportHeight;
	const clampedOffset = Math.max(0, Math.min(scrollOffset, maxScroll));
	const height = Math.max(
		1,
		Math.min(
			viewportHeight,
			Math.round((viewportHeight / totalLines) * viewportHeight),
		),
	);
	const maxTop = viewportHeight - height;
	const scrollTop = maxScroll - clampedOffset;
	const top =
		maxScroll === 0 ? 0 : Math.round((scrollTop / maxScroll) * maxTop);
	return {top, height};
}

/** Builds the divider rule with an optional scroll hint when the transcript overflows. */
export function buildDivider(
	columns: number,
	maxScroll: number,
	scrollOffset: number,
): string {
	const width = Math.max(0, columns - 2);
	if (width === 0) return '';
	let label = '';
	if (maxScroll > 0 && scrollOffset > 0) {
		label = ` ↓ ${scrollOffset} more below · End for latest `;
	} else if (maxScroll > 0) {
		label = ' ↑/↓ scroll ';
	}
	if (!label || label.length + 2 >= width) {
		return '─'.repeat(width);
	}
	const left = width - label.length - 2;
	return `${'─'.repeat(left)}${label}──`;
}

/** Loads the formatted completion status message shown on launch and after a workflow ends. */
async function loadStatusMessage(
	store: WorkflowStore,
): Promise<{text: string; boldLines?: ReadonlySet<string>}> {
	const listed = await store.listNames();
	if (!listed.ok) return {text: listed.message};
	if (!listed.value.length)
		return {text: 'No workflows yet. Use /create to add one.'};
	const results = await Promise.all(
		listed.value.map(workflowName => store.read(workflowName)),
	);
	const invalid = results.find(result => !result.ok);
	if (invalid && !invalid.ok) return {text: invalid.message};
	const workflows = results.flatMap(result =>
		result.ok ? [result.value] : [],
	);
	return {text: formatStatus(workflows), boldLines: STATUS_SECTION_TITLES};
}

/**
 * Parses the three optional list answers saved at the selected offset.
 * @param values Raw validated prompt answers.
 * @param startIndex Index of the apps answer in `values`.
 * @returns Parsed apps, URLs, and files, or the first parsing message.
 */
function parsePromptLists(
	values: string[],
	startIndex: number,
): Result<{apps: string[]; webUrls: string[]; files: string[]}> {
	const apps = parseSpaceDelimitedList(values[startIndex] ?? '');
	if (!apps.ok) return apps;
	const webUrls = parseSpaceDelimitedList(values[startIndex + 1] ?? '');
	if (!webUrls.ok) return webUrls;
	const files = parseSpaceDelimitedList(values[startIndex + 2] ?? '');
	if (!files.ok) return files;
	return success({
		apps: apps.value,
		webUrls: webUrls.value,
		files: files.value,
	});
}

/** Formats workflows grouped by whether they have been run today. */
export function formatStatus(workflows: Workflow[]): string {
	const runToday = workflows
		.filter(workflow => workflow.is_run)
		.map(workflow => `- ${workflow.name}`);
	const notRun = workflows
		.filter(workflow => !workflow.is_run)
		.map(workflow => `- ${workflow.name}`);
	return [
		'Run today:',
		...(runToday.length ? runToday : ['(none)']),
		'',
		'Not run yet:',
		...(notRun.length ? notRun : ['(none)']),
	].join('\n');
}

/** Formats all workflows with full details grouped by whether they have been run today. */
export function formatWorkflowList(workflows: Workflow[]): string {
	const runToday = workflows
		.filter(workflow => workflow.is_run)
		.map(workflow => formatWorkflow(workflow));
	const notRun = workflows
		.filter(workflow => !workflow.is_run)
		.map(workflow => formatWorkflow(workflow));
	return [
		'Run today:',
		...(runToday.length ? [runToday.join('\n\n')] : ['(none)']),
		'',
		'Not run yet:',
		...(notRun.length ? [notRun.join('\n\n')] : ['(none)']),
	].join('\n');
}

/** Builds the TUI help text for every supported slash command. */
export function helpText(): string {
	const formatGroup = (entries: Array<[string, string]>) =>
		entries.map(([command, description]) => `${command}: ${description}`);
	const workflowCommands: Array<[string, string]> = [
		[
			'/show <name>',
			'View a workflow with its status and details, or leave out the name to see them all.',
		],
		['/create', 'Set up a new workflow step by step (type /cancel to abort).'],
		['/delete <name>', 'Remove a workflow.'],
		[
			'/run <name>',
			'Starts the specified workflow. This command marks a workflow complete for today.',
		],
	];
	const activeWorkflowCommands: Array<[string, string]> = [
		['/alerts <on|off>', 'Turn the 5-minute and 1-minute reminders on or off.'],
		['/stop', 'Stop the current workflow and return to the status view.'],
	];
	const otherCommands: Array<[string, string]> = [['/quit', 'Close Timebox.']];
	return [
		'Workflows:',
		...formatGroup(workflowCommands),
		'',
		'While a workflow is running:',
		...formatGroup(activeWorkflowCommands),
		'',
		'Editing workflows:',
		'Edit a workflow directly by opening ~/.timebox/workflows/<name>.json',
		'(or $TIMEBOX_DATA_DIR/<name>.json if set).',
		'',
		'Other:',
		...formatGroup(otherCommands),
	].join('\n');
}

/**
 * Formats remaining timer seconds rounded up to whole minutes.
 * @param seconds Non-negative remaining seconds.
 * @returns Timer display string such as `29 minutes` or `1 minute`.
 */
export function formatMinutes(seconds: number): string {
	const minutes = Math.max(0, Math.ceil(seconds / 60));
	return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}
