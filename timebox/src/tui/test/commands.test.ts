import assert from 'node:assert/strict';
import test from 'node:test';
import {
	handleSlashCommand,
	HELP_SECTION_TITLES,
	loadStatusMessage,
	type CommandContext,
} from '../commands.js';
import {STATUS_SECTION_TITLES} from '../workflow-format.js';
import {WorkflowStore} from '../../core/index.js';
import {failure, success} from '../../core/result.js';
import {withTempDirectory, workflowInput} from '../../core/test/helpers.js';

function createContext(store: CommandContext['store']) {
	const responses: Array<{text: string; boldLines?: ReadonlySet<string>}> = [];
	const calls: string[] = [];
	const context: CommandContext = {
		store,
		respond(text, boldLines) {
			responses.push(boldLines ? {text, boldLines} : {text});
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
			return {workflow: '', remainingSeconds: 0, muted: !enabled, running: false};
		},
		stopWorkflow() {
			calls.push('stopWorkflow');
			return success({
				workflow: '',
				remainingSeconds: 0,
				muted: false,
				running: false,
			});
		},
		exit() {
			calls.push('exit');
		},
	};
	return {context, responses, calls};
}

test('handleSlashCommand dispatches help, create, alerts, quit, and unknown commands', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const {context, responses, calls} = createContext(store);

		await handleSlashCommand('/help', context);
		assert.equal(responses[0]?.boldLines, HELP_SECTION_TITLES);

		await handleSlashCommand('/create', context);
		assert.ok(calls.includes('startCreate'));
		assert.match(responses[1]?.text ?? '', /Workflow name/);

		await handleSlashCommand('/alerts off', context);
		assert.ok(calls.includes('alerts:false'));
		assert.equal(responses[2]?.text, 'Timer reminders turned off.');

		await handleSlashCommand('/alerts maybe', context);
		assert.equal(responses[3]?.text, 'Usage: /alerts <on|off>');

		await handleSlashCommand('/quit', context);
		assert.ok(calls.includes('exit'));

		await handleSlashCommand('/bogus', context);
		assert.match(responses[4]?.text ?? '', /Unknown command: \/bogus/);
	});
});

test('loadStatusMessage handles empty store and groups saved workflows', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const empty = await loadStatusMessage(store);
		assert.equal(empty.text, 'No workflows yet. Use /create to add one.');

		await store.create(workflowInput('morning'));
		const populated = await loadStatusMessage(store);
		assert.equal(populated.boldLines, STATUS_SECTION_TITLES);
		assert.match(populated.text, /Not run yet:\n- morning/);
	});
});
