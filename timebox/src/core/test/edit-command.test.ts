import assert from 'node:assert/strict';
import test from 'node:test';
import {WorkflowStore} from '../workflow-store.js';
import {expectValue, withTempDirectory, workflowInput} from './helpers.js';

test('edit changes time and items while keeping the workflow name fixed', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const created = expectValue(await store.create(workflowInput('Deep Work')));
		const updated = expectValue(await store.update(created.name, {
			durationMinutes: 40,
			apps: ['Editor'],
			webUrls: ['https://example.com'],
			files: ['/tmp/notes.md'],
		}));
		assert.equal(updated.name, 'deep-work');
		assert.equal(updated.duration_minutes, 40);
		assert.deepEqual(updated.apps, ['Editor']);
		assert.deepEqual(updated.web_urls, ['https://example.com']);
		assert.deepEqual(updated.files, ['/tmp/notes.md']);
	});
});

test('edit rejects invalid time before writing changes', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const created = expectValue(await store.create(workflowInput('Deep Work')));
		const update = await store.update(created.name, {
			durationMinutes: 0,
			apps: [],
			webUrls: [],
			files: [],
		});
		assert.equal(update.ok, false);
		if (!update.ok) assert.match(update.message, /positive whole number/);
		assert.equal(expectValue(await store.read(created.name)).duration_minutes, 25);
	});
});

test('edit rejects attempts to supply a new name', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const created = expectValue(await store.create(workflowInput('Deep Work')));
		const update = await store.update(created.name, {
			name: 'Different Name',
			durationMinutes: 40,
			apps: [],
			webUrls: [],
			files: [],
		});
		assert.equal(update.ok, false);
		if (!update.ok) assert.match(update.message, /unsupported field 'name'/);
	});
});
