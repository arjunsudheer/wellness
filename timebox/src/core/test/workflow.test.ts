import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import {
	validateWorkflow,
	validateWorkflowInput,
	type Workflow,
	type WorkflowAction,
} from '../workflow.js';
import {WorkflowStore} from '../workflow-store.js';
import {WorkflowService} from '../workflow-service.js';
import {
	commandForAction,
	runWorkflow,
	SystemStepTimer,
	type ActionExecutor,
	type StepTimer,
} from '../workflow-runner.js';
import {parseSpaceDelimitedList} from '../workflow-input.js';

test('validates a complete workflow input and rejects malformed values', () => {
	assert.deepEqual(
		validateWorkflowInput({
			name: 'Homework',
			durationMinutes: 30,
			apps: ['Calculator'],
			webUrls: ['https://example.com'],
			files: ['/notes/math.md'],
		}),
		{
			name: 'Homework',
			durationMinutes: 30,
			apps: ['Calculator'],
			webUrls: ['https://example.com'],
			files: ['/notes/math.md'],
		},
	);
	assert.throws(
		() =>
			validateWorkflowInput({
				name: 'Homework',
				durationMinutes: 0,
				apps: [],
				webUrls: [],
				files: [],
			}),
		TypeError,
	);
	assert.throws(
		() =>
			validateWorkflowInput({
				name: 'Homework',
				durationMinutes: 30,
				apps: [' '],
				webUrls: [],
				files: [],
			}),
		TypeError,
	);
	assert.throws(() => validateWorkflow({schema_version: 2}), TypeError);
});

test('parses space-delimited lists and preserves quoted paths', () => {
	assert.deepEqual(parseSpaceDelimitedList('Calculator Safari'), [
		'Calculator',
		'Safari',
	]);
	assert.deepEqual(parseSpaceDelimitedList('/tmp/a.txt "/tmp/my notes.txt"'), [
		'/tmp/a.txt',
		'/tmp/my notes.txt',
	]);
	assert.throws(
		() => parseSpaceDelimitedList('"unfinished path'),
		/closing double quote/,
	);
});

test('creates, edits, reloads, and deletes one workflow file', async () => {
	const directory = await makeTempDirectory();
	try {
		const store = new WorkflowStore(directory);
		const service = new WorkflowService(store, noOpActions, noOpTimer);
		const created = await service.createWorkflow({
			name: 'Homework',
			durationMinutes: 30,
			apps: ['Calculator'],
			webUrls: ['https://example.com'],
			files: ['/notes/math.md'],
		});
		assert.equal(created.id, 'homework');
		assert.deepEqual(await service.getWorkflow(created.id), created);
		assert.match(
			await readFile(path.join(directory, 'homework.json'), 'utf8'),
			/"web_urls"/,
		);

		const updated = await service.updateWorkflow(created.id, {
			name: 'Study Session',
			durationMinutes: 45,
			apps: ['Editor'],
			webUrls: [],
			files: ['/notes/new.md'],
		});
		assert.equal(updated.id, 'homework');
		assert.equal(updated.name, 'Study Session');
		assert.equal(updated.duration_minutes, 45);
		assert.deepEqual(updated.apps, ['Editor']);

		await service.deleteWorkflow(created.id);
		assert.deepEqual(await service.listWorkflows(), []);
		await assert.rejects(service.getWorkflow(created.id), /was not found/);
	} finally {
		await rm(directory, {recursive: true, force: true});
	}
});

test('rejects duplicate workflow ids and malformed stored JSON', async () => {
	const directory = await makeTempDirectory();
	try {
		const store = new WorkflowStore(directory);
		const input = {
			name: 'Study',
			durationMinutes: 15,
			apps: [],
			webUrls: [],
			files: [],
		};
		await store.create(input);
		await assert.rejects(store.create(input), {
			message: "Workflow 'study' already exists.",
		});
		await writeFile(path.join(directory, 'broken.json'), '{');
		await assert.rejects(store.read('broken'), {
			message: "Workflow 'broken' contains invalid JSON.",
		});
	} finally {
		await rm(directory, {recursive: true, force: true});
	}
});

test('opens apps, URLs, and files before starting the workflow timer', async () => {
	const events: string[] = [];
	const actions: ActionExecutor = {
		execute: async action => {
			events.push(action.type);
		},
	};
	const timer: StepTimer = {
		wait: async workflow => {
			events.push(`wait:${workflow.name}`);
		},
	};
	const workflow = createWorkflow({
		apps: ['Calculator'],
		web_urls: ['https://example.com'],
		files: ['/notes/math.md'],
	});

	await runWorkflow(workflow, actions, timer);
	assert.deepEqual(events, [
		'open_app',
		'open_url',
		'open_file',
		'wait:Homework',
	]);
});

test('supports timer mute, unmute, add-time, show, and quit commands', async () => {
	const input = new PassThrough();
	const output = new PassThrough();
	let outputText = '';
	output.on('data', (chunk: Buffer) => {
		outputText += chunk.toString();
	});
	const timer = new SystemStepTimer(input, output, 10, true);
	const waiting = timer.wait(createWorkflow());
	input.write('mute\nadd 2\nshow\nunmute\nquit\n');

	await assert.rejects(waiting, {message: 'Workflow stopped by user.'});
	assert.match(outputText, /Timer announcements muted/);
	assert.match(outputText, /Added 2 minutes/);
	assert.match(outputText, /left for Homework/);
	assert.match(outputText, /Timer announcements unmuted/);
});

test('maps actions to default application commands', () => {
	assert.deepEqual(
		commandForAction({type: 'open_url', url: 'https://example.com'}, 'darwin'),
		['open', ['https://example.com']],
	);
	assert.deepEqual(
		commandForAction({type: 'open_file', path: '/tmp/my notes.md'}, 'linux'),
		['xdg-open', ['/tmp/my notes.md']],
	);
	assert.deepEqual(
		commandForAction({type: 'open_app', app: 'Calculator'}, 'darwin'),
		['open', ['-a', 'Calculator']],
	);
});

const noOpActions: ActionExecutor = {
	execute: async (_action: WorkflowAction) => {},
};
const noOpTimer: StepTimer = {wait: async (_workflow: Workflow) => {}};

function createWorkflow(overrides: Partial<Workflow> = {}): Workflow {
	return {
		schema_version: 1,
		id: 'homework',
		name: 'Homework',
		duration_minutes: 25,
		apps: [],
		web_urls: [],
		files: [],
		...overrides,
	};
}

async function makeTempDirectory(): Promise<string> {
	return mkdtemp(path.join(os.tmpdir(), 'timebox-test-'));
}
