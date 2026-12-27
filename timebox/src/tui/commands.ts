import {
	normalize,
	type Result,
	type TimerSnapshot,
	type Workflow,
	type WorkflowStore,
} from '../core/index.js';
import {
	formatStatusMessage,
	formatWorkflow,
	formatWorkflowListMessage,
	type FormattedMessage,
} from './workflow-format.js';
import {CREATE_PROMPTS} from './workflow-prompts.js';

export type CommandContext = {
	store: WorkflowStore;
	respond: (text: string, boldLineNumbers?: ReadonlySet<number>) => void;
	startCreate: () => void;
	startWorkflow: (name: string) => Promise<Result<Workflow>>;
	setAlertsEnabled: (isEnabled: boolean) => TimerSnapshot;
	stopWorkflow: () => Result<TimerSnapshot>;
	exit: () => void;
};

/**
Loads the formatted completion status message shown on launch and after a workflow ends.
*/
export async function loadStatusMessage(
	store: WorkflowStore,
): Promise<FormattedMessage> {
	const workflows = await store.readAll();
	if (!workflows.ok) {
		return {text: workflows.message};
	}

	if (workflows.value.length === 0) {
		return {text: 'No workflows yet. Use /create to add one.'};
	}

	return formatStatusMessage(workflows.value);
}

/**
Dispatches a trimmed slash command (including its leading `/`).
*/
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
	const [name = '', ...arguments_] = command.slice(1).split(/\s+/v);
	const rawName = arguments_.join(' ').trim();

	switch (name.toLowerCase()) {
		case 'help': {
			const help = helpMessage();
			respond(help.text, help.boldLineNumbers);
			break;
		}

		case 'show': {
			if (rawName === '') {
				const workflows = await store.readAll();
				if (!workflows.ok) {
					respond(workflows.message);
					break;
				}

				if (workflows.value.length === 0) {
					respond('No workflows yet. Use /create to add one.');
					break;
				}

				const formatted = formatWorkflowListMessage(workflows.value);
				respond(formatted.text, formatted.boldLineNumbers);
				break;
			}

			const normalized = normalize(rawName);
			if (!normalized.ok) {
				respond(normalized.message);
				break;
			}

			const found = await store.read(normalized.value);
			if (!found.ok) {
				respond(found.message);
				break;
			}

			respond(formatWorkflow(found.value));
			break;
		}

		case 'create': {
			startCreate();
			respond(`${CREATE_PROMPTS[0].prompt} (or /cancel):`);
			break;
		}

		case 'delete': {
			if (rawName === '') {
				respond('Usage: /delete <workflow-name>');
				break;
			}

			const normalized = normalize(rawName);
			if (!normalized.ok) {
				respond(normalized.message);
				break;
			}

			const deleted = await store.delete(normalized.value);
			respond(
				deleted.ok ? `Deleted workflow ${normalized.value}.` : deleted.message,
			);
			break;
		}

		case 'run': {
			if (rawName === '') {
				respond('Usage: /run <workflow-name>');
				break;
			}

			const normalized = normalize(rawName);
			if (!normalized.ok) {
				respond(normalized.message);
				break;
			}

			const started = await startWorkflow(normalized.value);
			respond(
				started.ok
					? `Starting ${started.value.name}. Marked complete for today.`
					: started.message,
			);
			break;
		}

		case 'alerts': {
			const mode = arguments_[0]?.toLowerCase();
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
			if (!stopped.ok) {
				respond(stopped.message);
			}

			break;
		}

		case 'quit': {
			exit();
			break;
		}

		default: {
			respond(`Unknown command: /${name}. Type /help for available commands.`);
		}
	}
}

/**
Builds the TUI help message and the exact line indices of its section headings.
*/
export function helpMessage(): FormattedMessage {
	const formatGroup = (entries: Array<[string, string]>) =>
		entries.map(([command, description]) => `${command}: ${description}`);
	const sections: Array<{title: string; lines: string[]}> = [
		{
			title: 'Workflows:',
			lines: formatGroup([
				[
					'/show <name>',
					'View a workflow with its status and details, or leave out the name to see them all.',
				],
				[
					'/create',
					'Set up a new workflow step by step (type /cancel to abort).',
				],
				['/delete <name>', 'Remove a workflow.'],
				[
					'/run <name>',
					'Starts the specified workflow. This command marks a workflow complete for today.',
				],
			]),
		},
		{
			title: 'While a workflow is running:',
			lines: formatGroup([
				[
					'/alerts <on|off>',
					'Turn audible 5-minute, 1-minute, and completion alerts on or off.',
				],
				['/stop', 'Stop the current workflow and append the status view.'],
			]),
		},
		{
			title: 'Editing workflows:',
			lines: [
				'Edit a workflow directly by opening ~/.timebox/workflows/<name>.json',
				'(or $TIMEBOX_DATA_DIR/<name>.json if set).',
			],
		},
		{
			title: 'Other:',
			lines: formatGroup([['/quit', 'Close Timebox.']]),
		},
	];

	const lines: string[] = [];
	const boldLineNumbers = new Set<number>();
	for (const [index, section] of sections.entries()) {
		if (index > 0) {
			lines.push('');
		}

		boldLineNumbers.add(lines.length);
		lines.push(section.title, ...section.lines);
	}

	return {text: lines.join('\n'), boldLineNumbers};
}

/**
Builds the plain-text TUI help text for every supported slash command.
*/
export function helpText(): string {
	return helpMessage().text;
}
