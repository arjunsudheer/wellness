import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {WorkflowStore} from '../workflow-store.js';
import {expectValue, withTempDirectory, workflowInput} from './helpers.js';

test('new workflows default is_run to false and preserve it across edits', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const created = expectValue(await store.create(workflowInput('Deep Work')));
		assert.equal(created.is_run, false);
		const marked = expectValue(await store.setRunStatus(created.name, true));
		assert.equal(marked.is_run, true);
		const updated = expectValue(await store.update(created.name, {
			durationMinutes: 45,
			apps: [],
			webUrls: [],
			files: [],
		}));
		assert.equal(updated.is_run, true);
	});
});

test('existing workflow JSON without is_run defaults to false and rejects non-booleans', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		await writeFile(path.join(directory, 'legacy.json'), JSON.stringify({
			schema_version: 1,
			name: 'legacy',
			duration_minutes: 15,
			apps: [],
			web_urls: [],
			files: [],
		}));
		assert.equal(expectValue(await store.read('legacy')).is_run, false);

		await writeFile(path.join(directory, 'invalid.json'), JSON.stringify({
			schema_version: 1,
			name: 'invalid',
			duration_minutes: 15,
			apps: [],
			web_urls: [],
			files: [],
			is_run: 'yes',
		}));
		assert.equal((await store.read('invalid')).ok, false);
	});
});

test('resetAllRunStatus resets only workflows marked as run', async () => {
	await withTempDirectory(async directory => {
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
