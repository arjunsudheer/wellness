import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {WorkflowStore} from '../workflow-store.js';
import {expectValue, withTempDirectory, workflowInput} from './helpers.js';

test('delete removes the exact workflow file', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const created = expectValue(await store.create(workflowInput('Deep Work')));
		assert.equal((await store.delete(created.name)).ok, true);
		assert.equal((await store.read(created.name)).ok, false);
	});
});

test('delete removes an existing file without parsing its contents', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		await writeFile(path.join(directory, 'not-json.json'), '{broken');
		assert.equal((await store.delete('not-json')).ok, true);
		await writeFile(path.join(directory, 'malformed.json'), '{broken');
		assert.equal((await store.delete('malformed')).ok, true);
		assert.deepEqual(expectValue(await store.listNames()), []);
	});
});

test('delete reports a missing workflow without throwing', async () => {
	await withTempDirectory(async directory => {
		const result = await new WorkflowStore(directory).delete('absent');
		assert.deepEqual(result, {ok: false, message: "Workflow 'absent' was not found."});
	});
});

test('delete refuses to remove a directory matching a workflow filename', async () => {
	await withTempDirectory(async directory => {
		await mkdir(path.join(directory, 'folder.json'));
		const result = await new WorkflowStore(directory).delete('folder');
		assert.deepEqual(result, {ok: false, message: "Workflow 'folder' was not found."});
	});
});
