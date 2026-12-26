import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {WorkflowStore} from '../workflow-store.js';
// eslint-disable-next-line node-test/no-import-test-files
import {expectValue, withTemporaryDirectory, workflowInput} from './helpers.js';

void test('new workflows default is_run to false and persist status updates', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const created = expectValue(await store.create(workflowInput('Deep Work')));
		assert.equal(created.is_run, false);
		const marked = expectValue(await store.setRunStatus(created.name, true));
		assert.equal(marked.is_run, true);
		assert.equal(expectValue(await store.read(created.name)).is_run, true);
	});
});

void test('workflow JSON requires a boolean is_run field', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		/* eslint-disable @typescript-eslint/naming-convention -- Persisted workflow JSON schema keys. */
		await writeFile(
			path.join(directory, 'missing.json'),
			JSON.stringify({
				schema_version: 1,
				name: 'missing',
				duration_minutes: 15,
				apps: [],
				web_urls: [],
				files: [],
			}),
		);
		const missing = await store.read('missing');
		assert.equal(missing.ok, false);

		await writeFile(
			path.join(directory, 'invalid.json'),
			JSON.stringify({
				schema_version: 1,
				name: 'invalid',
				duration_minutes: 15,
				apps: [],
				web_urls: [],
				files: [],
				is_run: 'yes',
			}),
		);
		/* eslint-enable @typescript-eslint/naming-convention */
		const invalid = await store.read('invalid');
		assert.equal(invalid.ok, false);
	});
});

void test('resetAllRunStatus resets only workflows marked as run', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		await store.create(workflowInput('Morning'));
		await store.create(workflowInput('Evening'));
		expectValue(await store.setRunStatus('morning', true));
		const resetCount = expectValue(await store.resetAllRunStatus());
		assert.equal(resetCount, 1);
		assert.equal(expectValue(await store.read('morning')).is_run, false);
		assert.equal(expectValue(await store.read('evening')).is_run, false);
	});
});
