import {
	WORKFLOW_RUNNING_STORE_ERROR,
	type WorkflowRunner,
	type WorkflowStore,
} from '../core/index.js';
import {CREATE_PROMPTS} from './create-prompts.js';
import {
	formatStatusMessage,
	formatWorkflow,
	formatWorkflowListMessage,
	type FormattedMessage,
} from './show-format.js';

export const SLASH_COMMANDS = [
	'alerts',
	'create',
	'delete',
	'help',
	'quit',
	'run',
	'show',
	'stop',
] as const;

export const ARGUMENT_COMMANDS: ReadonlySet<string> = new Set([
	'alerts',
	'delete',
	'run',
	'show',
]);

export const WORKFLOW_NAME_COMMANDS: ReadonlySet<string> = new Set([
	'delete',
	'run',
	'show',
]);

export type CommandContext = {
	store: WorkflowStore;
	runner: WorkflowRunner;
	respond: (text: string, boldLineNumbers?: ReadonlySet<number>) => void;
	startCreate: () => void;
	exit: () => void;
};

/**
 Loads the formatted completion status message shown on launch and after a workflow ends.
 @param store Workflow store to query.
 @returns Formatted message text with optional bold section heading line indices.
 */
export async function loadStatusMessage(
	store: WorkflowStore,
): Promise<FormattedMessage> {
	const workflows = await store.show();
	if (!workflows.ok) {
		return {text: workflows.message};
	}

	if (workflows.value.length === 0) {
		return {text: 'No workflows yet. Use /create to add one.'};
	}

	return formatStatusMessage(workflows.value);
}

/**
 Dispatches a trimmed command directly to `core/`, rejecting inputs without a leading `/`.
 @param command Raw trimmed command entered by the user.
 @param context Core handles, response writer, create-wizard starter, and exit callback.
 */
export async function handleSlashCommand(
	command: string,
	context: CommandContext,
): Promise<void> {
	const {store, runner, respond, startCreate, exit} = context;
	if (!command.startsWith('/')) {
		respond('Commands must start with /. Type /help for available commands.');
		return;
	}

	const [name = '', ...arguments_] = command.slice(1).split(/\s+/v);
	const commandName = name.toLowerCase();
	const rawName = arguments_.join(' ').trim();

	switch (commandName) {
		case 'help': {
			const help = helpMessage();
			respond(help.text, help.boldLineNumbers);
			break;
		}

		case 'show': {
			const found = await store.show(rawName === '' ? undefined : rawName);
			if (!found.ok) {
				respond(found.message);
				break;
			}

			if (rawName === '') {
				if (found.value.length === 0) {
					respond('No workflows yet. Use /create to add one.');
					break;
				}

				const formatted = formatWorkflowListMessage(found.value);
				respond(formatted.text, formatted.boldLineNumbers);
				break;
			}

			const workflow = found.value[0];
			respond(workflow ? formatWorkflow(workflow) : 'Workflow was not found.');
			break;
		}

		case 'create': {
			if (runner.getStatus().running) {
				respond(WORKFLOW_RUNNING_STORE_ERROR);
				break;
			}

			startCreate();
			respond(`${CREATE_PROMPTS[0].prompt} (or /cancel):`);
			break;
		}

		case 'delete': {
			if (rawName === '') {
				respond('Usage: /delete <workflow-name>');
				break;
			}

			const deleted = await store.delete(rawName);
			respond(
				deleted.ok ? `Deleted workflow ${deleted.value}.` : deleted.message,
			);
			break;
		}

		case 'run': {
			if (rawName === '') {
				respond('Usage: /run <workflow-name>');
				break;
			}

			const started = await runner.run(rawName);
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

			const updated = runner.setAlerts(mode === 'on');
			respond(updated.ok ? `Timer reminders turned ${mode}.` : updated.message);
			break;
		}

		case 'stop': {
			const stopped = runner.stop();
			if (!stopped.ok) {
				respond(stopped.message);
			}

			break;
		}

		case 'quit': {
			runner.quit();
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
 @returns Formatted help text and bold heading line numbers.
 */
export function helpMessage(): FormattedMessage {
	const formatGroup = (entries: Array<[string, string]>) =>
		entries.map(([command, description]) => `${command}: ${description}`);
	const sections: Array<{title: string; lines: string[]}> = [
		{
			title: 'Workflows (unavailable while a workflow is running):',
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
			lines: formatGroup([
				[
					'/alerts <on|off>',
					'Turn audible 5-minute, 1-minute, and completion alerts on or off (works anytime).',
				],
				['/quit', 'Close Timebox.'],
			]),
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
 @returns Help text string.
 */
export function helpText(): string {
	return helpMessage().text;
}
