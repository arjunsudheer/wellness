#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {WorkflowStore} from './workflow-store.js';
import {runWorkflow, SystemActionExecutor, SystemStepTimer} from './workflow-runner.js';
import {parseSpaceDelimitedList} from './workflow-input.js';
import {normalize, type WorkflowInput, type WorkflowUpdateInput} from './workflow.js';
import {failure, success, type Result} from './result.js';

const dataDirectory = process.env['TIMEBOX_DATA_DIR'] ?? path.join(os.homedir(), '.timebox', 'workflows');
const store = new WorkflowStore(dataDirectory);
const actions = new SystemActionExecutor();
const timer = new SystemStepTimer();

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const result = await run(process.argv.slice(2));
	if (!result.ok) {
		console.error(result.message);
		process.exitCode = 1;
	}
}

/**
 * Dispatches one CLI command and writes successful command output.
 * @param args Arguments following the executable name.
 * @returns Success, or a user-facing usage, validation, storage, or execution message.
 */
export async function run(args: string[]): Promise<Result<void>> {
	const [command, ...values] = args;
	switch (command) {
		case 'list': {
			const names = await store.listNames();
			if (!names.ok) return names;
			if (names.value.length === 0) {
				console.log('No workflows found. Create one with: timebox create');
				return success(undefined);
			}
			for (const name of names.value) console.log(name);
			return success(undefined);
		}
		case 'show': {
			const name = requireValue(values, 0, 'timebox show <workflow-name>');
			if (!name.ok) return name;
			const workflow = await store.read(name.value);
			if (!workflow.ok) return workflow;
			console.log(JSON.stringify(workflow.value, null, 2));
			return success(undefined);
		}
		case 'create': {
			if (values.length > 0) return failure('Use `timebox create` to answer the workflow prompts.');
			const input = await promptWorkflowFields();
			if (!input.ok) return input;
			if (!('name' in input.value)) return failure('Create prompt did not collect a workflow name.');
			const workflow = await store.create(input.value);
			if (!workflow.ok) return workflow;
			console.log(`Created workflow '${workflow.value.name}'.`);
			return success(undefined);
		}
		case 'edit': {
			const name = requireValue(values, 0, 'timebox edit <workflow-name>');
			if (!name.ok) return name;
			const existing = await store.read(name.value);
			if (!existing.ok) return existing;
			const input = await promptWorkflowFields(name.value);
			if (!input.ok) return input;
			if ('name' in input.value) return failure('Edit prompt unexpectedly included a workflow name.');
			const workflow = await store.update(name.value, input.value);
			if (!workflow.ok) return workflow;
			console.log(`Updated workflow '${workflow.value.name}'.`);
			return success(undefined);
		}
		case 'delete': {
			const name = requireValue(values, 0, 'timebox delete <workflow-name>');
			if (!name.ok) return name;
			const exists = await store.exists(name.value);
			if (!exists.ok) return exists;
			if (!exists.value) return failure(`Workflow '${name.value}' was not found.`);
			const prompts = createPrompts();
			const answer = await prompts.ask(`Delete '${name.value}'? (y/n): `);
			prompts.close();
			if (!answer.ok) return answer;
			if (answer.value.trim().toLowerCase() !== 'y') {
				console.log('Delete cancelled.');
				return success(undefined);
			}
			const deleted = await store.delete(name.value);
			if (!deleted.ok) return deleted;
			console.log(`Deleted workflow '${name.value}'.`);
			return success(undefined);
		}
		case 'run': {
			const name = requireValue(values, 0, 'timebox run <workflow-name>');
			if (!name.ok) return name;
			const workflow = await store.read(name.value);
			if (!workflow.ok) return workflow;
			console.log(`Running '${workflow.value.name}' for ${workflow.value.duration_minutes} minutes.`);
			return runWorkflow(
				workflow.value,
				action => actions.execute(action),
				current => timer.wait(current),
			);
		}
		case 'help':
		case '--help':
		case '-h':
			printHelp();
			return success(undefined);
		default:
			return failure(`Unknown command '${command ?? ''}'. Run 'timebox help' for usage.`);
	}
}

/**
 * Collects and validates workflow fields through reusable prompts.
 * @param name Omit to collect a new workflow name; provide an existing name to collect edit fields only.
 * @returns Create fields or immutable edit fields, or a validation/input message.
 */
async function promptWorkflowFields(name?: string): Promise<Result<WorkflowInput | WorkflowUpdateInput>> {
	const prompts = createPrompts();
	const normalizedName = name
		? success(name)
		: await askUntil(prompts, 'Workflow name: ', answer => normalize(answer));
	if (!normalizedName.ok) {
		prompts.close();
		return normalizedName;
	}

	if (!name) {
		const exists = await store.exists(normalizedName.value);
		if (!exists.ok || exists.value) {
			prompts.close();
			return exists.ok ? failure(`Workflow '${normalizedName.value}' already exists.`) : exists;
		}
	}

	const duration = await askUntil(prompts, 'Time (minutes): ', validateDuration);
	if (!duration.ok) {
		prompts.close();
		return duration;
	}
	const apps = await askList(prompts, 'Apps (space-delimited): ');
	if (!apps.ok) {
		prompts.close();
		return apps;
	}
	const webUrls = await askList(prompts, 'Web URLs (space-delimited): ');
	if (!webUrls.ok) {
		prompts.close();
		return webUrls;
	}
	const files = await askList(prompts, 'Files (space-delimited; double-quote paths with spaces): ');
	prompts.close();
	if (!files.ok) return files;
	if (name) {
		return success({durationMinutes: duration.value, apps: apps.value, webUrls: webUrls.value, files: files.value});
	}
	return success({name: normalizedName.value, durationMinutes: duration.value, apps: apps.value, webUrls: webUrls.value, files: files.value});
}

/**
 * Prompts until the user enters a valid space-delimited list.
 * @param prompts Active line reader used to ask the user.
 * @param label Prompt text shown before the list.
 * @returns Parsed entries, including an empty list when the user presses Enter.
 */
async function askList(prompts: Prompts, label: string): Promise<Result<string[]>> {
	return askUntil(prompts, label, parseSpaceDelimitedList);
}

/**
 * Repeats a prompt until its validator succeeds or input closes.
 * @param prompts Active line reader used to ask the user.
 * @param label Prompt text shown before each attempt.
 * @param validate Converts one raw answer to a validated value or message.
 * @returns The first validated answer, or an input-closed message.
 */
async function askUntil<T>(
	prompts: Prompts,
	label: string,
	validate: (answer: string) => Result<T>,
): Promise<Result<T>> {
	while (true) {
		const answer = await prompts.ask(label);
		if (!answer.ok) return answer;
		const result = validate(answer.value);
		if (result.ok) return result;
		console.log(result.message);
	}
}

/**
 * Validates a prompt answer as a positive whole number of minutes.
 * @param answer Raw time entered by the user.
 * @returns Parsed minutes or a validation message.
 */
function validateDuration(answer: string): Result<number> {
	const durationMinutes = Number(answer);
	return Number.isInteger(durationMinutes) && durationMinutes > 0
		? success(durationMinutes)
		: failure('Workflow time must be a positive whole number of minutes.');
}

type Prompts = {
	/** Displays a prompt and returns the next entered line or an input-closed message. */
	ask(message: string): Promise<Result<string>>;
	/** Closes the readline interface and releases its input stream. */
	close(): void;
};

/**
 * Creates a prompt reader that also preserves lines piped before an ask begins.
 * @returns A reader with `ask` and `close` operations for one CLI prompt session.
 */
function createPrompts(): Prompts {
	const terminal = createInterface({input: process.stdin, output: process.stdout});
	const answers: string[] = [];
	const pending: Array<(result: Result<string>) => void> = [];
	let closed = false;
	terminal.on('line', answer => {
		const next = pending.shift();
		if (next) next(success(answer));
		else answers.push(answer);
	});
	terminal.on('close', () => {
		closed = true;
		for (const next of pending.splice(0)) next(failure('Input ended before all prompts were answered.'));
	});
	return {
		ask(message) {
			process.stdout.write(message);
			const answer = answers.shift();
			if (answer !== undefined) return Promise.resolve(success(answer));
			if (closed) return Promise.resolve(failure('Input ended before all prompts were answered.'));
			return new Promise(resolve => pending.push(resolve));
		},
		close() {
			terminal.close();
		},
	};
}

/**
 * Returns a required positional argument or a usage message.
 * @param values Positional arguments following the command.
 * @param index Zero-based argument position to read.
 * @param usage Usage string shown when the argument is absent.
 * @returns The argument value or a usage failure.
 */
function requireValue(values: string[], index: number, usage: string): Result<string> {
	const value = values[index];
	return value ? success(value) : failure(`Usage: ${usage}`);
}

/** Prints supported CLI commands and their prompt conventions. */
function printHelp(): void {
	console.log(`Timebox workflow commands:
  timebox create                   Prompt for a complete workflow
  timebox edit <workflow-name>     Edit time and items without renaming
  timebox delete <workflow-name>   Delete a workflow
  timebox list                     List workflow names
  timebox show <workflow-name>     Show workflow JSON
  timebox run <workflow-name>      Run a workflow

Create asks for a name, time, apps, web URLs, and files. Edit starts at time.
Separate list items with spaces. Double-quote file paths that contain spaces.

Set TIMEBOX_DATA_DIR to use a different workflow directory.`);
}
