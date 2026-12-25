import {homedir} from 'node:os';
import path from 'node:path';
import {useEffect, useMemo, useRef, useState} from 'react';
import {Box, Text, useApp, useInput} from 'ink';
import {parseSpaceDelimitedList, runWorkflow, SystemActionExecutor, WorkflowClock, WorkflowStore, type TimerSnapshot, type Workflow} from '../core/index.js';
import {createLlamaServeManager, createSandboxedTimeboxAgent, type WorkflowAgentEvent, type WorkflowAgentHost} from '../agent/index.js';
import {formatWorkflow} from './workflow-format.js';
import {validatePromptAnswer} from './workflow-prompts.js';
import {failure, success, type Result} from '../core/result.js';

type Message = {id: number; role: 'you' | 'timebox'; text: string; boldLines?: ReadonlySet<string>};
type PromptSession = {kind: 'create' | 'edit' | 'confirm-complete'; name?: string; values: string[]; index: number};

const HELP_SECTION_TITLES = new Set(['Workflows:', 'While a workflow is running:', 'Other:']);
const STATUS_SECTION_TITLES = new Set(['Run today:', 'Not run yet:']);

const CREATE_PROMPTS = ['Workflow name', 'Time in minutes', 'Apps (space separated)', 'Web URLs (space separated)', 'Files (quote paths with spaces)'];
const EDIT_PROMPTS = ['Time in minutes', 'Apps (space separated)', 'Web URLs (space separated)', 'Files (quote paths with spaces)'];

/**
 * Renders the full-screen Timebox interface and dispatches interactive commands.
 * @returns The Ink layout containing the transcript, status bar, and command field.
 */
export default function App() {
	const {exit} = useApp();
	const [size, setSize] = useState({columns: process.stdout.columns ?? 80, rows: process.stdout.rows ?? 24});
	const [input, setInput] = useState('');
	const [messages, setMessages] = useState<Message[]>([
		{id: 0, role: 'timebox', text: 'Welcome to Timebox! Type /help to see commands, or type a message to send to the agent.'},
	]);
	const [scrollOffset, setScrollOffset] = useState(0);
	const [prompt, setPrompt] = useState<PromptSession>();
	const [runningWorkflowName, setRunningWorkflowName] = useState('');
	const [agentBusy, setAgentBusy] = useState(false);
	const [timerSnapshot, setTimerSnapshot] = useState<TimerSnapshot>({workflow: '', remainingSeconds: 0, muted: false, running: false});
	const nextId = useRef(1);
	const runningWorkflowRef = useRef('');
	const agentBusyRef = useRef(false);
	const mountedRef = useRef(true);
	const timer = useMemo(() => new WorkflowClock(
		text => {
			if (!mountedRef.current) return;
			setMessages(previous => [...previous, {id: nextId.current++, role: 'timebox', text}]);
			setScrollOffset(0);
		},
	), []);
	const store = useMemo(() => {
		const directory = process.env['TIMEBOX_DATA_DIR'] ?? path.join(homedir(), '.timebox', 'workflows');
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
		const resize = () => setSize({columns: process.stdout.columns ?? 80, rows: process.stdout.rows ?? 24});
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
				const previousMinutes = Math.max(0, Math.ceil(previous.remainingSeconds / 60));
				const nextMinutes = Math.max(0, Math.ceil(snapshot.remainingSeconds / 60));
				if (
					previous.running === snapshot.running
					&& previous.workflow === snapshot.workflow
					&& previous.muted === snapshot.muted
					&& previousMinutes === nextMinutes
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
		setTimerSnapshot(previous => (snapshot.running || !runningWorkflowRef.current ? snapshot : {...previous, muted: snapshot.muted}));
	};

	const addMessage = (role: Message['role'], text: string, boldLines?: ReadonlySet<string>) => {
		if (!mountedRef.current) return;
		setMessages(previous => [...previous, {id: nextId.current++, role, text, ...(boldLines ? {boldLines} : {})}]);
		setScrollOffset(0);
	};
	const respond = (text: string, boldLines?: ReadonlySet<string>) => addMessage('timebox', text, boldLines);

	/**
	 * Starts a saved workflow, launches its items, and keeps timer UI state synchronized.
	 * Shared by `/run` and the LangChain agent's `run_workflow` tool.
	 */
	const startWorkflow = async (name: string): Promise<Result<Workflow>> => {
		if (timer.getSnapshot().running || runningWorkflowRef.current) {
			return failure('A workflow is already running.');
		}
		const found = await store.read(name);
		if (!found.ok) return found;
		const workflow = found.value;
		runningWorkflowRef.current = workflow.name;
		if (mountedRef.current) {
			setRunningWorkflowName(workflow.name);
			setTimerSnapshot({...timer.getSnapshot(), workflow: workflow.name, remainingSeconds: workflow.duration_minutes * 60, running: true});
		}
		void runWorkflow(
			workflow,
			action => actions.execute(action),
			current => timer.wait(current),
		).then(async result => {
			if (!mountedRef.current) return;
			setTimerSnapshot(timer.getSnapshot());
			if (result.ok) {
				const updated = await store.setRunStatus(workflow.name, true);
				respond(updated.ok
					? `Timer finished for ${workflow.name}. Marked as complete for today.`
					: `Timer finished for ${workflow.name}, but couldn't save status: ${updated.message}`);
			} else if (result.message === 'Workflow stopped by user.') {
				setPrompt({kind: 'confirm-complete', name: workflow.name, values: [], index: 0});
				respond(`Stopped ${workflow.name}. Mark it as complete for today? (y/n)`);
			} else {
				respond(result.message);
			}
		}).finally(() => {
			runningWorkflowRef.current = '';
			if (mountedRef.current) setRunningWorkflowName('');
		});
		return success(workflow);
	};

	const addWorkflowTime = (minutes: number): Result<TimerSnapshot> => {
		const added = timer.addTime(minutes);
		const snapshot = timer.getSnapshot();
		if (mountedRef.current) setTimerSnapshot(snapshot);
		return added.ok ? success(snapshot) : added;
	};

	const muteTimer = (): TimerSnapshot => {
		timer.mute();
		if (mountedRef.current) syncTimerSnapshot();
		return timer.getSnapshot();
	};

	const unmuteTimer = (): TimerSnapshot => {
		timer.unmute();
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
		addTime: addWorkflowTime,
		muteTimer,
		unmuteTimer,
		stopWorkflow: stopActiveWorkflow,
		getTimerSnapshot: () => timer.getSnapshot(),
		onEvent: event => {
			if (!mountedRef.current) return;
			if (event.type === 'run_status_changed') {
				setPrompt(current => (current?.kind === 'confirm-complete' && current.name === event.workflow.name ? undefined : current));
			}
			respond(formatAgentEvent(event));
		},
	};
	const agentHostRef = useRef<WorkflowAgentHost>(currentAgentHost);
	agentHostRef.current = currentAgentHost;

	const llamaServer = useMemo(() => createLlamaServeManager(), []);

	const agent = useMemo(() => createSandboxedTimeboxAgent({
		host: {
			store,
			startWorkflow: name => agentHostRef.current.startWorkflow(name),
			addTime: minutes => agentHostRef.current.addTime(minutes),
			muteTimer: () => agentHostRef.current.muteTimer(),
			unmuteTimer: () => agentHostRef.current.unmuteTimer(),
			stopWorkflow: () => agentHostRef.current.stopWorkflow(),
			getTimerSnapshot: () => agentHostRef.current.getTimerSnapshot(),
			onEvent: event => agentHostRef.current.onEvent?.(event),
		},
	}), [store]);

	useEffect(() => {
		let active = true;
		void llamaServer.ensureReady().then(result => {
			// Skip printing here if a submitted message is already awaiting ensureReady() and will report it.
			if (!active || result.ok || agentBusyRef.current) return;
			respond(result.message);
		});
		return () => {
			active = false;
			agent.dispose?.();
			llamaServer.stop();
		};
	}, [agent, llamaServer]);

	/**
	 * Persists a fully collected create or edit prompt session.
	 * @param session Validated answers and workflow identity for the active prompt sequence.
	 */
	const finishPrompt = async (session: PromptSession) => {
		const lists = parsePromptLists(session.values, session.kind === 'create' ? 2 : 1);
		if (!lists.ok) {
			respond(lists.message);
			setPrompt(undefined);
			return;
		}
		const result = session.kind === 'create'
			? await store.create({
				name: session.values[0]!,
				durationMinutes: Number(session.values[1]),
				...lists.value,
			})
			: await store.update(session.name!, {
				durationMinutes: Number(session.values[0]),
				...lists.value,
			});
		if (!result.ok) respond(result.message);
		else respond(`Workflow ${session.kind === 'create' ? 'created' : 'updated'}: ${result.value.name}`);
		setPrompt(undefined);
	};

	/**
	 * Validates one prompt answer and advances only when it is valid.
	 * @param answer Raw value entered for the active prompt.
	 */
	const submitPromptAnswer = async (answer: string) => {
		if (!prompt || prompt.kind === 'confirm-complete') return;
		const validation = validatePromptAnswer(prompt.kind, prompt.index, answer);
		if (!validation.ok) {
			respond(`Invalid ${promptLabels(prompt)[prompt.index]?.toLowerCase()}: ${validation.message} Try again.`);
			return;
		}
		const accepted = validation.value;
		if (prompt.kind === 'create' && prompt.index === 0) {
			const existing = await store.exists(accepted);
			if (!existing.ok) {
				respond(existing.message);
				return;
			}
			if (existing.value) {
				respond(`Invalid workflow name: Workflow '${accepted}' already exists. Try again.`);
				return;
			}
		}
		const values = [...prompt.values, accepted];
		if (prompt.index + 1 >= promptLabels(prompt).length) {
			void finishPrompt({...prompt, values});
			return;
		}
		const next = {...prompt, values, index: prompt.index + 1};
		setPrompt(next);
		respond(`${promptLabels(next)[next.index]}:`);
	};

	/**
	 * Adds a submitted line to the transcript and handles a slash command or agent message.
	 * @param raw Raw text currently in the command field.
	 */
	const submit = async (raw: string) => {
		const command = raw.trim();
		if (prompt) {
			addMessage('you', command || '(empty)');
			if (prompt.kind === 'confirm-complete') {
				const answer = command.toLowerCase();
				if (answer === 'y' || answer === 'yes') {
					const updated = await store.setRunStatus(prompt.name!, true);
					setPrompt(undefined);
					respond(updated.ok ? `Marked ${prompt.name} as complete for today.` : updated.message);
				} else if (answer === 'n' || answer === 'no' || answer === '/cancel') {
					setPrompt(undefined);
					respond(`Okay, ${prompt.name} wasn't marked as complete.`);
				} else {
					respond('Please answer y or n.');
				}
				return;
			}
			if (command === '/cancel') {
				setPrompt(undefined);
				respond('Workflow editing cancelled.');
			} else {
				void submitPromptAnswer(command);
			}
			return;
		}
		if (!command) return;
		addMessage('you', command);

		if (!command.startsWith('/')) {
			if (agentBusyRef.current) {
				respond('Still waiting on the agent response.');
				return;
			}
			agentBusyRef.current = true;
			setAgentBusy(true);
			try {
				const ready = await llamaServer.ensureReady();
				if (!ready.ok) {
					respond(ready.message);
					return;
				}
				const result = await agent.send(command);
				respond(result.ok ? result.value : result.message);
			} finally {
				agentBusyRef.current = false;
				if (mountedRef.current) setAgentBusy(false);
			}
			return;
		}

		const [name, ...args] = command.slice(1).split(/\s+/);
		const workflowName = args[0];
		switch (name?.toLowerCase()) {
				case 'help':
					respond(helpText(), HELP_SECTION_TITLES);
					break;
				case 'list': {
					const result = await store.listNames();
					respond(!result.ok ? result.message : result.value.length ? result.value.join('\n') : 'No workflows yet. Use /create to add one.');
					break;
				}
				case 'status': {
					const listed = await store.listNames();
					if (!listed.ok) {
						respond(listed.message);
						break;
					}
					if (!listed.value.length) {
						respond('No workflows yet. Use /create to add one.');
						break;
					}
					const results = await Promise.all(listed.value.map(workflowName => store.read(workflowName)));
					const invalid = results.find(result => !result.ok);
					if (invalid && !invalid.ok) {
						respond(invalid.message);
						break;
					}
					const workflows = results.flatMap(result => (result.ok ? [result.value] : []));
					respond(formatStatus(workflows), STATUS_SECTION_TITLES);
					break;
				}
				case 'show': {
					const listed = workflowName ? undefined : await store.listNames();
					if (listed && !listed.ok) {
						respond(listed.message);
						break;
					}
					const names = workflowName ? [workflowName] : listed?.value ?? [];
					if (!names.length) {
						respond('No workflows to show. Use /create to add one.');
						break;
					}
					const results = await Promise.all(names.map(name => store.read(name)));
					const invalid = results.find(result => !result.ok);
					respond(invalid && !invalid.ok ? invalid.message : results.map(result => result.ok ? formatWorkflow(result.value) : '').join('\n\n'));
					break;
				}
				case 'create':
					setPrompt({kind: 'create', values: [], index: 0});
					respond(`${CREATE_PROMPTS[0]}:`);
					break;
				case 'edit': {
					if (!workflowName) {
						respond('Usage: /edit <workflow-name>');
						break;
					}
					const found = await store.read(workflowName);
					if (!found.ok) {
						respond(found.message);
						break;
					}
					const workflow = found.value;
					const values = [String(workflow.duration_minutes), workflow.apps.join(' '), workflow.web_urls.join(' '), workflow.files.map(quoteIfNeeded).join(' ')];
					setPrompt({kind: 'edit', name: workflow.name, values: [], index: 0});
					respond(`Editing ${workflow.name}. Its name stays fixed. Current values: ${values.join(' | ')}`);
					respond(`${EDIT_PROMPTS[0]}:`);
					break;
				}
				case 'delete': {
					if (!workflowName) {
						respond('Usage: /delete <workflow-name>');
						break;
					}
					const deleted = await store.delete(workflowName);
					respond(deleted.ok ? `Deleted workflow ${workflowName}.` : deleted.message);
					break;
				}
				case 'run': {
					if (!workflowName) {
						respond('Usage: /run <workflow-name>');
						break;
					}
					const started = await startWorkflow(workflowName);
					respond(started.ok ? `Starting ${started.value.name}.` : started.message);
					break;
				}
				case 'mute':
					muteTimer();
					respond('Timer reminders muted.');
					break;
				case 'unmute':
					unmuteTimer();
					respond('Timer reminders unmuted.');
					break;
				case 'add': {
					const minutes = Number(workflowName);
					if (!Number.isInteger(minutes) || minutes < 1) {
						respond('Usage: /add <positive minutes>');
						break;
					}
					const added = addWorkflowTime(minutes);
					respond(added.ok ? `Added ${minutes} minute${minutes === 1 ? '' : 's'}.` : added.message);
					break;
				}
				case 'stop': {
					const stopped = stopActiveWorkflow();
					respond(stopped.ok ? 'Stopping the current workflow.' : stopped.message);
					break;
				}
				case 'quit':
				case 'exit':
					exit();
					break;
				default:
					respond(`Unknown command: /${name ?? ''}. Type /help for available commands.`);
		}
	};

	const width = Math.max(20, size.columns - 4);
	const viewportHeight = Math.max(3, size.rows - 5);
	const transcriptLines = messages.flatMap(message => wrapMessage(message, width));
	const maxScroll = Math.max(0, transcriptLines.length - viewportHeight);
	const clampedScrollOffset = Math.min(scrollOffset, maxScroll);
	const visibleLines = transcriptLines.slice(maxScroll - clampedScrollOffset, maxScroll - clampedScrollOffset + viewportHeight);
	const scrollbar = computeScrollbar(transcriptLines.length, viewportHeight, clampedScrollOffset);
	const workflowStatus = runningWorkflowName || timerSnapshot.workflow || 'idle';

	const scrollBy = (delta: number) => {
		setScrollOffset(offset => Math.max(0, Math.min(maxScroll, Math.min(offset, maxScroll) + delta)));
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
		if (!key.ctrl && !key.meta && character) setInput(value => value + character);
	});

	return (
		<Box flexDirection="column" width={size.columns} height={size.rows}>
			<Box flexDirection="row" flexGrow={1} paddingX={1} overflow="hidden">
				<Box flexDirection="column" flexGrow={1} overflow="hidden">
					{visibleLines.map(line => (
						<Text key={line.key} {...(line.role === 'you' ? {color: 'cyan'} : {})}>
							{line.first && <Text bold>{line.role === 'you' ? 'you › ' : 'timebox › '}</Text>}
							{line.bold ? <Text bold>{line.text}</Text> : line.text}
						</Text>
					))}
				</Box>
				<Box flexDirection="column" width={1} marginLeft={1} flexShrink={0}>
					{scrollbar && Array.from({length: viewportHeight}, (_, row) => {
						const isThumb = row >= scrollbar.top && row < scrollbar.top + scrollbar.height;
						return <Text key={row} color={isThumb ? 'cyan' : 'gray'}>{isThumb ? '┃' : '│'}</Text>;
					})}
				</Box>
			</Box>
			<Box paddingX={1} height={1} overflow="hidden"><Text color="gray">{buildDivider(size.columns, maxScroll, clampedScrollOffset)}</Text></Box>
			<Box paddingX={1} justifyContent="space-between">
				<Text>WORKFLOW <Text color={workflowStatus === 'idle' ? 'gray' : 'cyan'}>{workflowStatus}</Text></Text>
				{agentBusy && <Text>AGENT <Text color="magenta">thinking</Text></Text>}
				<Text>TIME <Text color="yellow">{timerSnapshot.running ? formatMinutes(timerSnapshot.remainingSeconds) : '--'}</Text></Text>
				<Text>ALERTS <Text color={timerSnapshot.muted ? 'red' : 'green'}>{timerSnapshot.muted ? 'muted' : 'on'}</Text></Text>
			</Box>
			<Box borderStyle="round" borderColor="gray" paddingX={1} height={3}>
				<Text color="green" bold>› </Text><Text {...(input ? {} : {color: 'gray'})} wrap="truncate">{input || (prompt ? `Answer: ${promptLabels(prompt)[prompt.index]}` : agentBusy ? 'Agent is thinking...' : 'Message or /command')}</Text><Text color="gray">▌</Text>
			</Box>
		</Box>
	);
}

type TranscriptLine = {key: string; role: Message['role']; text: string; first: boolean; bold?: boolean};

/**
 * Wraps a transcript message to the available width while preserving its speaker label.
 * @param message Transcript entry to wrap.
 * @param width Available text columns.
 * @returns Display lines with stable keys and role metadata.
 */
export function wrapMessage(message: Message, width: number): TranscriptLine[] {
	const label = `${message.role === 'you' ? 'you › ' : 'timebox › '}`;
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
	const height = Math.max(1, Math.min(viewportHeight, Math.round((viewportHeight / totalLines) * viewportHeight)));
	const maxTop = viewportHeight - height;
	const scrollTop = maxScroll - clampedOffset;
	const top = maxScroll === 0 ? 0 : Math.round((scrollTop / maxScroll) * maxTop);
	return {top, height};
}

/** Builds the divider rule with an optional scroll hint when the transcript overflows. */
export function buildDivider(columns: number, maxScroll: number, scrollOffset: number): string {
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

/** Returns the ordered field labels for the selected prompt sequence. */
function promptLabels(session: PromptSession): string[] {
	if (session.kind === 'confirm-complete') return ['y or n'];
	return session.kind === 'create' ? CREATE_PROMPTS : EDIT_PROMPTS;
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
	return success({apps: apps.value, webUrls: webUrls.value, files: files.value});
}

/** Formats workflows grouped by whether they have been run today. */
export function formatStatus(workflows: Workflow[]): string {
	const runToday = workflows.filter(workflow => workflow.is_run).map(workflow => `- ${workflow.name}`);
	const notRun = workflows.filter(workflow => !workflow.is_run).map(workflow => `- ${workflow.name}`);
	return [
		'Run today:',
		...(runToday.length ? runToday : ['(none)']),
		'',
		'Not run yet:',
		...(notRun.length ? notRun : ['(none)']),
	].join('\n');
}

/** Builds the TUI help text for every supported slash command. */
export function helpText(): string {
	const formatGroup = (entries: Array<[string, string]>) => entries.map(([command, description]) => `${command}: ${description}`);
	const workflowCommands: Array<[string, string]> = [
		['/list', 'See all your saved workflows.'],
		['/status', 'See which workflows have been run today.'],
		['/show <name>', 'View a workflow, or leave out the name to see them all.'],
		['/create', 'Set up a new workflow step by step.'],
		['/edit <name>', "Update a workflow's time, apps, links, or files."],
		['/delete <name>', 'Remove a workflow.'],
		['/run <name>', 'Open everything in a workflow and start its timer.'],
	];
	const activeWorkflowCommands: Array<[string, string]> = [
		['/add <minutes>', 'Add extra minutes to the running timer.'],
		['/mute', 'Silence the 5-minute and 1-minute reminders.'],
		['/unmute', 'Turn reminders back on.'],
		['/stop', 'Stop the current workflow.'],
	];
	const otherCommands: Array<[string, string]> = [
		['/cancel', 'Cancel while creating or editing a workflow.'],
		['/quit', 'Close Timebox (Ctrl+C works too).'],
	];
	return [
		'Workflows:',
		...formatGroup(workflowCommands),
		'',
		'While a workflow is running:',
		...formatGroup(activeWorkflowCommands),
		'',
		'Other:',
		...formatGroup(otherCommands),
		'',
		'You can scroll with the arrow keys, Page Up/Down, or your mouse wheel.',
		'Anything without a / is sent to the agent.',
	].join('\n');
}

/**
 * Quotes a list value when whitespace would otherwise split it into multiple entries.
 * @param value App, URL, or file entry to display in a prompt hint.
 * @returns Original value, wrapped in escaped double quotes when it contains whitespace.
 */
function quoteIfNeeded(value: string): string {
	return /\s/.test(value) ? `"${value.replaceAll('"', '\\"')}"` : value;
}

/** Formats a state-changing event emitted by the LangChain agent for the TUI transcript. */
export function formatAgentEvent(event: WorkflowAgentEvent): string {
	switch (event.type) {
		case 'created':
			return `Workflow created: ${event.workflow.name} (${event.workflow.duration_minutes} minute${event.workflow.duration_minutes === 1 ? '' : 's'})`;
		case 'updated':
			return `Workflow updated: ${event.workflow.name}`;
		case 'deleted':
			return `Workflow deleted: ${event.name}`;
		case 'run_status_changed':
			return `Marked ${event.workflow.name} as ${event.workflow.is_run ? 'complete' : 'not run'} for today.`;
		case 'started':
			return `Starting ${event.workflow.name}.`;
		case 'time_added':
			return `Added ${event.minutes} minute${event.minutes === 1 ? '' : 's'}.`;
		case 'muted':
			return 'Timer reminders muted.';
		case 'unmuted':
			return 'Timer reminders unmuted.';
		case 'stopped':
			return 'Stopping the current workflow.';
	}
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
