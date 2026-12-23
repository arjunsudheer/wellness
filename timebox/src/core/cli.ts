#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {WorkflowService} from './workflow-service.js';
import {WorkflowStore} from './workflow-store.js';
import {SystemActionExecutor, SystemStepTimer} from './workflow-runner.js';
import {parseSpaceDelimitedList} from './workflow-input.js';
import type {WorkflowInput} from './workflow.js';

const dataDirectory =
	process.env['TIMEBOX_DATA_DIR'] ??
	path.join(os.homedir(), '.timebox', 'workflows');
const service = new WorkflowService(
	new WorkflowStore(dataDirectory),
	new SystemActionExecutor(),
	new SystemStepTimer(),
);

try {
	await run(process.argv.slice(2));
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}

async function run(args: string[]): Promise<void> {
	const [command, ...values] = args;
	switch (command) {
		case 'list': {
			const workflows = await service.listWorkflows();
			if (workflows.length === 0) {
				console.log('No workflows found. Create one with: timebox create');
				return;
			}

			for (const workflow of workflows) {
				console.log(
					`${workflow.id}\t${workflow.name}\t${workflow.duration_minutes} minutes`,
				);
			}
			return;
		}
		case 'show': {
			const id = requireValue(values, 0, 'timebox show <workflow-id>');
			console.log(JSON.stringify(await service.getWorkflow(id), null, 2));
			return;
		}
		case 'create': {
			if (values.length > 0) {
				throw new TypeError(
					'Use `timebox create` to answer the five workflow prompts.',
				);
			}
			const input = await promptForWorkflow();
			const workflow = await service.createWorkflow(input);
			console.log(`Created workflow '${workflow.name}' (${workflow.id}).`);
			return;
		}
		case 'edit': {
			const id = requireValue(values, 0, 'timebox edit <workflow-id>');
			await service.getWorkflow(id);
			const input = await promptForWorkflow();
			const workflow = await service.updateWorkflow(id, input);
			console.log(`Updated workflow '${workflow.name}'.`);
			return;
		}
		case 'delete': {
			const id = requireValue(values, 0, 'timebox delete <workflow-id>');
			const workflow = await service.getWorkflow(id);
			const prompts = createPrompts();
			try {
				const answer = await prompts.ask(`Delete '${workflow.name}'? (y/n): `);
				if (answer.trim().toLowerCase() !== 'y') {
					console.log('Delete cancelled.');
					return;
				}
				await service.deleteWorkflow(id);
				console.log(`Deleted workflow '${workflow.name}'.`);
			} finally {
				prompts.close();
			}
			return;
		}
		case 'run': {
			const id = requireValue(values, 0, 'timebox run <workflow-id>');
			await service.runWorkflow(id, workflow => {
				console.log(
					`Running '${workflow.name}' for ${workflow.duration_minutes} minutes.`,
				);
			});
			return;
		}
		case 'help':
		case '--help':
		case '-h':
			printHelp();
			return;
		default:
			throw new TypeError(
				`Unknown command '${command ?? ''}'. Run 'timebox help' for usage.`,
			);
	}
}

async function promptForWorkflow(): Promise<WorkflowInput> {
	const prompts = createPrompts();
	try {
		const name = await prompts.ask('Workflow name: ');
		const durationMinutes = Number(await prompts.ask('Time (minutes): '));
		const apps = parseSpaceDelimitedList(
			await prompts.ask('Apps (space-delimited): '),
		);
		const webUrls = parseSpaceDelimitedList(
			await prompts.ask('Web URLs (space-delimited): '),
		);
		const files = parseSpaceDelimitedList(
			await prompts.ask(
				'Files (space-delimited; double-quote paths with spaces): ',
			),
		);
		return {name, durationMinutes, apps, webUrls, files};
	} finally {
		prompts.close();
	}
}

function createPrompts(): {
	ask(message: string): Promise<string>;
	close(): void;
} {
	const terminal = createInterface({
		input: process.stdin,
		output: process.stdout,
	});
	const answers: string[] = [];
	const pending: Array<{
		resolve: (answer: string) => void;
		reject: (error: Error) => void;
	}> = [];
	let closed = false;

	terminal.on('line', answer => {
		const next = pending.shift();
		if (next) {
			next.resolve(answer);
		} else {
			answers.push(answer);
		}
	});
	terminal.on('close', () => {
		closed = true;
		for (const next of pending.splice(0)) {
			next.reject(new Error('Input ended before all prompts were answered.'));
		}
	});

	return {
		ask(message) {
			process.stdout.write(message);
			const answer = answers.shift();
			if (answer !== undefined) {
				return Promise.resolve(answer);
			}
			if (closed) {
				return Promise.reject(
					new Error('Input ended before all prompts were answered.'),
				);
			}

			return new Promise((resolve, reject) => pending.push({resolve, reject}));
		},
		close() {
			terminal.close();
		},
	};
}

function requireValue(values: string[], index: number, usage: string): string {
	const value = values[index];
	if (!value) {
		throw new TypeError(`Usage: ${usage}`);
	}
	return value;
}

function printHelp(): void {
	console.log(`Timebox workflow commands:
  timebox create                   Prompt for a complete workflow
  timebox edit <workflow-id>       Replace all workflow fields
  timebox delete <workflow-id>     Delete a workflow
  timebox list
  timebox show <workflow-id>
  timebox run <workflow-id>

Create and edit ask for a name, time, apps, web URLs, and files.
Separate list items with spaces. Double-quote file paths that contain spaces.
During a running timer, enter mute, unmute, add <minutes>, show, or quit.

Set TIMEBOX_DATA_DIR to use a different workflow directory.`);
}
