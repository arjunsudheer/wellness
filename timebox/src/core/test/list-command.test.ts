import {access, writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {WorkflowStore} from '../workflow-store.js';
import {expectValue, withTempDirectory, workflowInput} from './helpers.js';

test('listNames returns empty array without creating a missing directory', async () => {
	await withTempDirectory(async directory => {
		const missingDirectory = path.join(directory, 'not-created');
		const store = new WorkflowStore(missingDirectory);
		assert.deepEqual(expectValue(await store.listNames()), []);
		await assert.rejects(() => access(missingDirectory));
	});
});

test('list returns sorted workflow filenames without parsing JSON or showing extensions', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		expectValue(await store.create(workflowInput('Zeta')));
		expectValue(await store.create(workflowInput('Alpha')));
		await writeFile(path.join(directory, 'old-format.json'), '{"steps":[]}');
		await writeFile(path.join(directory, 'ignored.txt'), 'not a workflow');
		assert.deepEqual(expectValue(await store.listNames()), ['alpha', 'old-format', 'zeta']);
	});
});

test('readAll returns sorted validated workflows and fails on invalid JSON', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		expectValue(await store.create(workflowInput('Zeta')));
		expectValue(await store.create(workflowInput('Alpha')));
		assert.deepEqual(
			expectValue(await store.readAll()).map(item => item.name),
			['alpha', 'zeta'],
		);

		await writeFile(path.join(directory, 'broken.json'), '{not-json');
		const failed = await store.readAll();
		assert.equal(failed.ok, false);
	});
});
