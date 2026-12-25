import type {
	Result,
	TimerSnapshot,
	Workflow,
	WorkflowStore,
} from '../core/index.js';
import {
	formatStatus,
	formatWorkflow,
	formatWorkflowList,
	STATUS_SECTION_TITLES,
} from './workflow-format.js';
import {CREATE_PROMPTS} from './workflow-prompts.js';

export const HELP_SECTION_TITLES: ReadonlySet<string> = new Set([
	'Workflows:',
	'While a workflow is running:',
	'Editing workflows:',
	'Other:',
]);

export type CommandContext = {
	store: WorkflowStore;
	respond: (text: string, boldLines?: ReadonlySet<string>) => void;
	startCreate: () => void;
	startWorkflow: (name: string) => Promise<Result<Workflow>>;
	setAlertsEnabled: (enabled: boolean) => TimerSnapshot;
	stopWorkflow: () => Result<TimerSnapshot>;
	exit: () => void;
};

/** Loads the formatted completion status message shown on launch and after a workflow ends. */
export async function loadStatusMessage(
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

/** Dispatches a trimmed slash command (including its leading `/`). */
export async function handleSlashCommand(
	command: string,
	context: CommandContext,
): Promise<void> {
	const {
		store,
		respond,
		startCreate,
		startWorkflow,
		setAlertsEnabled,
		stopWorkflow,
		exit,
	} = context;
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
			startCreate();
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
			const stopped = stopWorkflow();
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
