import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {
	normalize,
	parseSpaceDelimitedList,
	WORKFLOW_RUNNING_STORE_ERROR,
	WorkflowStore,
} from '../workflow-store.js';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {expectValue, withTemporaryDirectory, workflowInput} from './helpers.js';

void test('normalize lowercases names, replaces spaces with hyphens, and rejects bad characters', () => {
	assert.deepEqual(normalize('  Deep   Work 2  '), {
		ok: true,
		value: 'deep-work-2',
	});
	assert.equal(normalize('bad!name').ok, false);
	assert.equal(normalize('-leading').ok, false);
	assert.equal(normalize('trailing-').ok, false);
	assert.equal(normalize('double--hyphen').ok, false);
	assert.equal(normalize('').ok, false);
});

void test('parseSpaceDelimitedList handles quotes, escapes, and validation errors', () => {
	assert.deepEqual(parseSpaceDelimitedList(''), {ok: true, value: []});
	assert.deepEqual(parseSpaceDelimitedList('notes "/My Files/a\\"b\\\\c.md"'), {
		ok: true,
		value: ['notes', '/My Files/a"b\\c.md'],
	});
	assert.equal(parseSpaceDelimitedList('"unclosed').ok, false);
	assert.equal(parseSpaceDelimitedList('""').ok, false);
});

void test('WorkflowStore create validates input, normalizes names, and rejects duplicates', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const created = expectValue(
			await store.create(
				workflowInput('Deep Work', {
					apps: ['notes'],
					webUrls: ['https://example.com'],
				}),
			),
		);
		assert.equal(created.name, 'deep-work');
		assert.equal(created.is_run, false);
		assert.equal(created.duration_minutes, 25);

		const duplicate = await store.create(workflowInput('deep   work'));
		assert.equal(duplicate.ok, false);

		const badName = await store.create(workflowInput('bad/name'));
		assert.equal(badName.ok, false);

		const badDuration = await store.create(
			workflowInput('bad-duration', {durationMinutes: 0}),
		);
		assert.equal(badDuration.ok, false);

		const unknownField = await store.create({
			...workflowInput('extra'),
			unexpected: true,
		});
		assert.equal(unknownField.ok, false);
	});
});

void test('WorkflowStore show lists sorted workflows or reads a single normalized workflow', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		assert.deepEqual(expectValue(await store.show()), []);

		expectValue(await store.create(workflowInput('Zulu')));
		expectValue(await store.create(workflowInput('Alpha')));

		const all = expectValue(await store.show());
		assert.deepEqual(
			all.map(item => item.name),
			['alpha', 'zulu'],
		);

		const single = expectValue(await store.show('  ALPHA  '));
		assert.equal(single.length, 1);
		assert.equal(single[0]?.name, 'alpha');

		const missing = await store.show('nope');
		assert.equal(missing.ok, false);

		await writeFile(path.join(directory, 'broken.json'), '{not json');
		const broken = await store.show('broken');
		assert.equal(broken.ok, false);
		assert.match(broken.message, /invalid json/iv);

		await writeFile(
			path.join(directory, 'mismatch.json'),
			JSON.stringify({
				/* eslint-disable @typescript-eslint/naming-convention -- Persisted workflow JSON schema keys. */
				schema_version: 1,
				name: 'other',
				duration_minutes: 10,
				apps: [],
				web_urls: [],
				files: [],
				is_run: false,
				/* eslint-enable @typescript-eslint/naming-convention */
			}),
		);
		const mismatch = await store.show('mismatch');
		assert.equal(mismatch.ok, false);
	});
});

void test('WorkflowStore delete removes normalized workflow files and reports missing ones', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		expectValue(await store.create(workflowInput('Morning Routine')));

		const deleted = expectValue(await store.delete('morning routine'));
		assert.equal(deleted, 'morning-routine');

		const missing = await store.delete('morning-routine');
		assert.equal(missing.ok, false);
		assert.match(missing.message, /not found/iv);

		const badName = await store.delete('invalid!name');
		assert.equal(badName.ok, false);
	});
});

void test('WorkflowStore setRunStatus updates one workflow or all workflows', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		expectValue(await store.create(workflowInput('One')));
		expectValue(await store.create(workflowInput('Two')));

		const marked = expectValue(await store.setRunStatus(true, 'ONE'));
		assert.equal(marked.name, 'one');
		assert.equal(marked.is_run, true);

		const resetCount = expectValue(await store.setRunStatus(false));
		assert.equal(resetCount, 1);

		const all = expectValue(await store.show());
		assert.ok(all.every(item => !item.is_run));

		const missing = await store.setRunStatus(true, 'missing');
		assert.equal(missing.ok, false);
	});
});

void test('WorkflowStore blocks all 4 commands while a workflow is running', async () => {
	await withTemporaryDirectory(async directory => {
		let isRunning = false;
		const store = new WorkflowStore(directory, () => isRunning);
		expectValue(await store.create(workflowInput('Active')));

		isRunning = true;
		assert.deepEqual(await store.create(workflowInput('Another')), {
			ok: false,
			message: WORKFLOW_RUNNING_STORE_ERROR,
		});
		assert.deepEqual(await store.show(), {
			ok: false,
			message: WORKFLOW_RUNNING_STORE_ERROR,
		});
		assert.deepEqual(await store.delete('active'), {
			ok: false,
			message: WORKFLOW_RUNNING_STORE_ERROR,
		});
		assert.deepEqual(await store.setRunStatus(false), {
			ok: false,
			message: WORKFLOW_RUNNING_STORE_ERROR,
		});
		assert.deepEqual(await store.setRunStatus(false, 'active'), {
			ok: false,
			message: WORKFLOW_RUNNING_STORE_ERROR,
		});
	});
});
