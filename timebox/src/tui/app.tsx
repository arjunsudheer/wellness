import {homedir} from 'node:os';
import path from 'node:path';
import {useEffect, useMemo, useRef, useState} from 'react';
import {Box, Text, useApp, useInput} from 'ink';
import {parseSpaceDelimitedList, runWorkflow, SystemActionExecutor, WorkflowClock, WorkflowStore, type TimerSnapshot} from '../core/index.js';
import {formatWorkflow} from './workflow-format.js';
import {validatePromptAnswer} from './workflow-prompts.js';
import {success, type Result} from '../core/result.js';

type Message = {id: number; role: 'you' | 'timebox'; text: string};
type PromptSession = {kind: 'create' | 'edit'; name?: string; values: string[]; index: number};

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
		{id: 0, role: 'timebox', text: 'Welcome to Timebox. Type /help to see commands. Plain text is sent to the agent.'},
	]);
	const [scrollOffset, setScrollOffset] = useState(0);
	const [prompt, setPrompt] = useState<PromptSession>();
	const [runningWorkflowName, setRunningWorkflowName] = useState('');
	const [timerSnapshot, setTimerSnapshot] = useState<TimerSnapshot>({workflow: '', remainingSeconds: 0, muted: false, running: false});
	const nextId = useRef(1);
	const timer = useMemo(() => new WorkflowClock(
		text => {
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
		const resize = () => setSize({columns: process.stdout.columns ?? 80, rows: process.stdout.rows ?? 24});
		process.stdout.on('resize', resize);
		return () => {
			process.stdout.off('resize', resize);
		};
	}, []);

	useEffect(() => {
		setTimerSnapshot(timer.getSnapshot());
		const interval = setInterval(() => setTimerSnapshot(timer.getSnapshot()), 60_000);
		return () => clearInterval(interval);
	}, [timer]);

	const addMessage = (role: Message['role'], text: string) => {
		setMessages(previous => [...previous, {id: nextId.current++, role, text}]);
		setScrollOffset(0);
	};
	const respond = (text: string) => addMessage('timebox', text);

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
		if (!prompt) return;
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
			respond('Message sent to agent');
			return;
		}

		const [name, ...args] = command.slice(1).split(/\s+/);
		const workflowName = args[0];
		switch (name?.toLowerCase()) {
				case 'help':
					respond(helpText());
					break;
				case 'list': {
					const result = await store.listNames();
					respond(!result.ok ? result.message : result.value.length ? result.value.join('\n') : 'No workflows yet. Use /create to add one.');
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
					if (timerSnapshot.running || runningWorkflowName) {
						respond('A workflow is already running.');
						break;
					}
					const found = await store.read(workflowName);
					if (!found.ok) {
						respond(found.message);
						break;
					}
					const workflow = found.value;
					setRunningWorkflowName(workflow.name);
				setTimerSnapshot({...timer.getSnapshot(), workflow: workflow.name, remainingSeconds: workflow.duration_minutes * 60, running: true});
					respond(`Starting ${workflow.name}.`);
				void runWorkflow(
					workflow,
					action => actions.execute(action),
					current => timer.wait(current),
				).then(result => {
						setTimerSnapshot(timer.getSnapshot());
						respond(result.ok ? `Timer finished for ${workflow.name}.` : result.message);
					}).finally(() => {
						setRunningWorkflowName('');
					});
					break;
				}
				case 'mute':
					timer.mute();
					setTimerSnapshot(timer.getSnapshot());
					respond('Timer announcements muted.');
					break;
				case 'unmute':
					timer.unmute();
					setTimerSnapshot(timer.getSnapshot());
					respond('Timer announcements unmuted.');
					break;
				case 'add': {
					const minutes = Number(workflowName);
					if (!Number.isInteger(minutes) || minutes < 1) {
						respond('Usage: /add <positive minutes>');
						break;
					}
					const added = timer.addTime(minutes);
					setTimerSnapshot(timer.getSnapshot());
					respond(added.ok ? `Added ${minutes} minute${minutes === 1 ? '' : 's'}.` : added.message);
					break;
				}
				case 'stop': {
					const stopped = timer.stop();
					respond(stopped.ok ? 'Stopping the current workflow.' : stopped.message);
					setTimerSnapshot(timer.getSnapshot());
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

	useInput((character, key) => {
		if (key.ctrl && character === 'c') {
			exit();
			return;
		}
		if (key.pageUp || (key.upArrow && !input)) {
			setScrollOffset(offset => Math.min(maxScroll, offset + Math.max(1, viewportHeight - 1)));
			return;
		}
		if (key.pageDown || (key.downArrow && !input)) {
			setScrollOffset(offset => Math.max(0, offset - Math.max(1, viewportHeight - 1)));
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

	const width = Math.max(20, size.columns - 4);
	const viewportHeight = Math.max(3, size.rows - 5);
	const transcriptLines = messages.flatMap(message => wrapMessage(message, width));
	const maxScroll = Math.max(0, transcriptLines.length - viewportHeight);
	const visibleLines = transcriptLines.slice(maxScroll - scrollOffset, maxScroll - scrollOffset + viewportHeight);
	const workflowStatus = runningWorkflowName || timerSnapshot.workflow || 'idle';

	return (
		<Box flexDirection="column" width={size.columns} height={size.rows}>
			<Box flexDirection="column" flexGrow={1} paddingX={1} overflow="hidden">
				{visibleLines.map(line => <Text key={line.key} {...(line.role === 'you' ? {color: 'cyan'} : {})}>{line.first && <Text bold>{line.role === 'you' ? 'you › ' : 'timebox › '}</Text>}{line.text}</Text>)}
			</Box>
			<Box paddingX={1} height={1} overflow="hidden"><Text color="gray">{'─'.repeat(size.columns - 2)}</Text></Box>
			<Box paddingX={1} justifyContent="space-between">
				<Text>WORKFLOW <Text color={workflowStatus === 'idle' ? 'gray' : 'cyan'}>{workflowStatus}</Text></Text>
				<Text>TIME <Text color="yellow">{timerSnapshot.running ? formatTime(timerSnapshot.remainingSeconds) : '--:--'}</Text></Text>
				<Text>ALERTS <Text color={timerSnapshot.muted ? 'red' : 'green'}>{timerSnapshot.muted ? 'muted' : 'on'}</Text></Text>
			</Box>
			<Box borderStyle="round" borderColor="gray" paddingX={1} height={3}>
				<Text color="green" bold>› </Text><Text {...(input ? {} : {color: 'gray'})} wrap="truncate">{input || (prompt ? `Answer: ${promptLabels(prompt)[prompt.index]}` : 'Message or /command')}</Text><Text color="gray">▌</Text>
			</Box>
		</Box>
	);
}

type TranscriptLine = {key: string; role: Message['role']; text: string; first: boolean};

/**
 * Wraps a transcript message to the available width while preserving its speaker label.
 * @param message Transcript entry to wrap.
 * @param width Available text columns.
 * @returns Display lines with stable keys and role metadata.
 */
function wrapMessage(message: Message, width: number): TranscriptLine[] {
	const label = `${message.role === 'you' ? 'you › ' : 'timebox › '}`;
	const textWidth = Math.max(8, width - label.length);
	const pieces = message.text.split('\n').flatMap(line => {
		if (!line) return [''];
		const result: string[] = [];
		let current = '';
		for (const word of line.split(/\s+/)) {
			if (current && current.length + word.length + 1 > textWidth) {
				result.push(current);
				current = word;
			} else {
				current += `${current ? ' ' : ''}${word}`;
			}
		}
		result.push(current);
		return result;
	});
	return pieces.map((text, index) => ({key: `${message.id}-${index}`, role: message.role, text: `${index === 0 ? '' : ' '.repeat(label.length)}${text}`, first: index === 0}));
}

/** Returns the ordered field labels for the selected prompt sequence. */
function promptLabels(session: PromptSession): string[] {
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

/** Builds the TUI help text with one explanation for every supported slash command. */
function helpText(): string {
	const commands: Array<[string, string]> = [
		['/list', 'List the exact normalized workflow names.'],
		['/show [name]', 'Show workflow details, or all workflows when no name is given.'],
		['/create', 'Create a workflow with five prompts. Invalid values are rejected immediately; optional lists can be left empty.'],
		['/edit <name>', 'Edit time and item lists through prompts. The workflow name stays fixed.'],
		['/delete <name>', 'Delete the workflow JSON file with this name.'],
		['/run <name>', 'Open its apps, URLs, and files, then start its timer.'],
		['/mute', 'Suppress timer alerts at five minutes and one minute remaining.'],
		['/unmute', 'Turn timer alerts back on.'],
		['/add <minutes>', 'Add whole minutes to the active workflow timer.'],
		['/stop', 'Stop the active workflow and timer.'],
		['/cancel', 'Cancel an in-progress create or edit prompt.'],
		['/quit', 'Exit Timebox. Ctrl+C also exits.'],
	];
	return ['Commands:', ...commands.map(([command, description]) => `${command}  —  ${description}`), '', 'Plain text is sent to the agent.'].join('\n');
}

/**
 * Quotes a list value when whitespace would otherwise split it into multiple entries.
 * @param value App, URL, or file entry to display in a prompt hint.
 * @returns Original value, wrapped in escaped double quotes when it contains whitespace.
 */
function quoteIfNeeded(value: string): string {
	return /\s/.test(value) ? `"${value.replaceAll('"', '\\"')}"` : value;
}

/**
 * Formats remaining timer seconds as a zero-padded `MM:SS` display.
 * @param seconds Non-negative remaining seconds.
 * @returns Timer display string.
 */
function formatTime(seconds: number): string {
	return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
