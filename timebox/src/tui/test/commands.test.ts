import assert from 'node:assert/strict';
import test from 'node:test';
import {
	handleSlashCommand,
	helpText,
	loadStatusMessage,
	type CommandContext,
} from '../commands.js';
import {failure, success, WorkflowStore} from '../../core/index.js';
// eslint-disable-next-line node-test/no-import-test-files
import {
	withTemporaryDirectory,
	workflowInput,
} from '../../core/test/helpers.js';

function createContext(store: CommandContext['store']) {
	const responses: Array<{
		text: string;
		boldLineNumbers?: ReadonlySet<number>;
	}> = [];
	const calls: string[] = [];
	const context: CommandContext = {
		store,
		respond(text, boldLineNumbers) {
			responses.push(boldLineNumbers ? {text, boldLineNumbers} : {text});
		},
		startCreate() {
			calls.push('startCreate');
		},
		async startWorkflow(name) {
			calls.push(`startWorkflow:${name}`);
			return failure('no timer in test');
		},
		setAlertsEnabled(enabled) {
			calls.push(`alerts:${enabled}`);
			return {
				workflow: '',
				remainingSeconds: 0,
				alertsEnabled: enabled,
				running: false,
			};
		},
		stopWorkflow() {
			calls.push('stopWorkflow');
			return success({
				workflow: '',
				remainingSeconds: 0,
				alertsEnabled: true,
				running: false,
			});
		},
		exit() {
			calls.push('exit');
		},
	};
	return {context, responses, calls};
}

void test('handleSlashCommand dispatches help, create, alerts, quit, and unknown commands', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const {context, responses, calls} = createContext(store);

		await handleSlashCommand('/help', context);
		const helpLines = responses[0]?.text.split('\n') ?? [];
		const boldHelpLines = [...(responses[0]?.boldLineNumbers ?? [])].map(
			index => helpLines[index],
		);
		assert.deepEqual(boldHelpLines, [
			'Workflows:',
			'While a workflow is running:',
			'Editing workflows:',
			'Other:',
		]);

		await handleSlashCommand('/create', context);
		assert.ok(calls.includes('startCreate'));
		assert.match(responses[1]?.text ?? '', /Workflow name/v);

		await handleSlashCommand('/alerts off', context);
		assert.ok(calls.includes('alerts:false'));
		assert.equal(responses[2]?.text, 'Timer reminders turned off.');

		await handleSlashCommand('/alerts maybe', context);
		assert.equal(responses[3]?.text, 'Usage: /alerts <on|off>');

		await handleSlashCommand('/quit', context);
		assert.ok(calls.includes('exit'));

		await handleSlashCommand('/bogus', context);
		assert.match(responses[4]?.text ?? '', /Unknown command: \/bogus/v);
	});
});

void test('handleSlashCommand normalizes workflow names for show, run, and delete', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		await store.create(workflowInput('Deep Work'));
		const {context, responses, calls} = createContext(store);

		await handleSlashCommand('/show Deep Work', context);
		assert.match(responses[0]?.text ?? '', /^deep-work\n/v);

		await handleSlashCommand('/run Deep Work', context);
		assert.ok(calls.includes('startWorkflow:deep-work'));

		await handleSlashCommand('/delete Deep Work', context);
		assert.equal(responses[2]?.text, 'Deleted workflow deep-work.');
	});
});

void test('loadStatusMessage handles empty store and returns bold heading indices', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const empty = await loadStatusMessage(store);
		assert.equal(empty.text, 'No workflows yet. Use /create to add one.');

		await store.create(workflowInput('morning'));
		const populated = await loadStatusMessage(store);
		const lines = populated.text.split('\n');
		const boldLines = [...(populated.boldLineNumbers ?? [])].map(
			index => lines[index],
		);
		assert.deepEqual(boldLines, ['Run today:', 'Not run yet:']);
		assert.match(populated.text, /Not run yet:\n- morning/v);
	});
});

void test('helpText uses /show and reflects the simplified command set and manual JSON editing instructions', () => {
	const text = helpText();
	assert.match(text, /Workflows:/v);
	assert.match(text, /While a workflow is running:/v);
	assert.match(text, /Editing workflows:/v);
	assert.match(text, /~\/\.timebox\/workflows\/<name>\.json/v);
	assert.match(text, /\/show <name>/v);
	assert.match(text, /\/create/v);
	assert.match(text, /\/delete <name>/v);
	assert.match(text, /\/run <name>/v);
	assert.match(text, /\/alerts <on\|off>/v);
	assert.match(text, /\/stop/v);
	assert.match(text, /\/quit/v);
	const removedCommands = [
		'/list',
		'/status',
		'/edit',
		'/add ',
		'/mute',
		'/unmute',
	];
	const presentRemoved = removedCommands.filter(removed =>
		text.includes(removed),
	);
	assert.deepEqual(
		presentRemoved,
		[],
		`Expected helpText not to include ${presentRemoved.join(', ')}`,
	);

	assert.doesNotMatch(text, /^\/cancel:/mv);
});
