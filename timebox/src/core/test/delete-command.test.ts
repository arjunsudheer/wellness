import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {WorkflowStore} from '../workflow-store.js';
// eslint-disable-next-line node-test/no-import-test-files
import {expectValue, withTemporaryDirectory, workflowInput} from './helpers.js';

void test('delete removes the exact workflow file', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const created = expectValue(await store.create(workflowInput('Deep Work')));
		const deleted = await store.delete(created.name);
		const readAfterDelete = await store.read(created.name);
		assert.equal(deleted.ok, true);
		assert.equal(readAfterDelete.ok, false);
	});
});

void test('delete removes an existing file without parsing its contents', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		await writeFile(path.join(directory, 'not-json.json'), '{broken');
		const deletedNotJson = await store.delete('not-json');
		assert.equal(deletedNotJson.ok, true);
		await writeFile(path.join(directory, 'malformed.json'), '{broken');
		const deletedMalformed = await store.delete('malformed');
		assert.equal(deletedMalformed.ok, true);
		assert.deepEqual(expectValue(await store.listNames()), []);
	});
});

void test('delete reports a missing workflow without throwing', async () => {
	await withTemporaryDirectory(async directory => {
		const result = await new WorkflowStore(directory).delete('absent');
		assert.deepEqual(result, {
			ok: false,
			message: "Workflow 'absent' was not found.",
		});
	});
});

void test('delete refuses to remove a directory matching a workflow filename', async () => {
	await withTemporaryDirectory(async directory => {
		await mkdir(path.join(directory, 'folder.json'));
		const result = await new WorkflowStore(directory).delete('folder');
		assert.deepEqual(result, {
			ok: false,
			message: "Workflow 'folder' was not found.",
		});
	});
});
