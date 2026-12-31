import assert from 'node:assert/strict';
import test from 'node:test';
import {createTimeboxCore, type TimeboxLogger} from '../../core/index.js';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {
	expectValue,
	withTemporaryDirectory,
	workflowInput,
} from '../../core/test/helpers.js';
import {handleSlashCommand, helpText, loadStatusMessage} from '../commands.js';

void test('handleSlashCommand delegates commands directly to core and updates status/help', async () => {
	await withTemporaryDirectory(async directory => {
		const core = createTimeboxCore(directory, {
			executeAction: async () => ({ok: true, value: undefined}),
			speak() {
				// No-op in tests.
			},
		});
		const responses: string[] = [];
		const infoEvents: string[] = [];
		const errorEvents: string[] = [];
		let isCreateStarted = false;
		let isExited = false;

		const logger: TimeboxLogger = {
			info(_source, event) {
				infoEvents.push(event);
			},
			error(_source, event) {
				errorEvents.push(event);
			},
		};

		const context = {
			store: core.store,
			runner: core.runner,
			logger,
			respond(text: string) {
				responses.push(text);
			},
			startCreate() {
				isCreateStarted = true;
			},
			exit() {
				isExited = true;
			},
		};

		await handleSlashCommand('/help', context);
		assert.match(responses.at(-1) ?? '', /works anytime/iv);

		await handleSlashCommand('/create', context);
		assert.equal(isCreateStarted, true);

		expectValue(await core.store.create(workflowInput('Study')));
		await handleSlashCommand('/show study', context);
		assert.match(responses.at(-1) ?? '', /^study\n/v);

		await handleSlashCommand('/alerts off', context);
		assert.equal(core.runner.getStatus().alertsEnabled, false);

		await handleSlashCommand('/run study', context);
		assert.equal(core.runner.getStatus().running, true);

		await handleSlashCommand('/show', context);
		assert.match(responses.at(-1) ?? '', /while a workflow is running/iv);

		await handleSlashCommand('/stop', context);
		assert.equal(core.runner.getStatus().running, false);

		await handleSlashCommand('/delete study', context);
		assert.match(responses.at(-1) ?? '', /Deleted workflow study/v);

		await handleSlashCommand('show', context);
		assert.match(responses.at(-1) ?? '', /must start with \//iv);

		await handleSlashCommand('/bogus', context);
		assert.match(responses.at(-1) ?? '', /Unknown command/v);

		await handleSlashCommand('/quit', context);
		assert.equal(isExited, true);
		assert.ok(infoEvents.includes('command.dispatch'));
		assert.ok(infoEvents.includes('app.exit'));
		assert.ok(errorEvents.includes('command.missing_slash'));
		assert.ok(errorEvents.includes('command.failed'));
		assert.ok(errorEvents.includes('command.unknown'));
	});
});

void test('loadStatusMessage handles empty store and returns bold heading indices', async () => {
	await withTemporaryDirectory(async directory => {
		const core = createTimeboxCore(directory);
		const empty = await loadStatusMessage(core.store);
		assert.match(empty.text, /No workflows yet/v);

		expectValue(await core.store.create(workflowInput('Done')));
		expectValue(await core.store.setRunStatus(true, 'done'));
		const populated = await loadStatusMessage(core.store);
		assert.match(populated.text, /Run today:/v);
		assert.ok(populated.boldLineNumbers?.has(0));
	});
});

void test('helpText reflects anytime /alerts and blocked store commands while running', () => {
	const text = helpText();
	assert.match(text, /\/show <name>/v);
	assert.match(text, /\/alerts <on\|off>:.*anytime/iv);
	assert.match(text, /unavailable while a workflow is running/iv);
});
