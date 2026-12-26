import {access, writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {WorkflowStore} from '../workflow-store.js';
// eslint-disable-next-line node-test/no-import-test-files
import {expectValue, withTemporaryDirectory, workflowInput} from './helpers.js';

void test('listNames returns empty array without creating a missing directory', async () => {
	await withTemporaryDirectory(async directory => {
		const missingDirectory = path.join(directory, 'not-created');
		const store = new WorkflowStore(missingDirectory);
		assert.deepEqual(expectValue(await store.listNames()), []);
		await assert.rejects(async () => access(missingDirectory), {
			code: 'ENOENT',
		});
	});
});

void test('list returns sorted workflow filenames without parsing JSON or showing extensions', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		expectValue(await store.create(workflowInput('Zeta')));
		expectValue(await store.create(workflowInput('Alpha')));
		await writeFile(path.join(directory, 'old-format.json'), '{"steps":[]}');
		await writeFile(path.join(directory, 'ignored.txt'), 'not a workflow');
		assert.deepEqual(expectValue(await store.listNames()), [
			'alpha',
			'old-format',
			'zeta',
		]);
	});
});

void test('readAll returns sorted validated workflows and fails on invalid JSON', async () => {
	await withTemporaryDirectory(async directory => {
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
