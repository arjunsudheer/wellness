import assert from 'node:assert/strict';
import test from 'node:test';
import {WorkflowStore} from '../workflow-store.js';
// eslint-disable-next-line node-test/no-import-test-files
import {expectValue, withTemporaryDirectory, workflowInput} from './helpers.js';

void test('create stores a normalized workflow name', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const created = expectValue(
			await store.create(workflowInput(' Deep Focus 2 ')),
		);
		assert.equal(created.name, 'deep-focus-2');
	});
});

void test('create rejects punctuation in a workflow name', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const invalid = await store.create(workflowInput('deep_focus'));
		assert.equal(invalid.ok, false);
		assert.match(
			invalid.ok ? '' : invalid.message,
			/Workflow name must use lowercase letters/v,
		);
	});
});

void test('create rejects duplicate normalized workflow names', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		await store.create(workflowInput('Deep Focus'));
		const duplicate = await store.create(workflowInput(' DEEP   FOCUS '));
		assert.equal(duplicate.ok, false);
		assert.equal(
			duplicate.ok ? '' : duplicate.message,
			"Workflow 'deep-focus' already exists.",
		);
	});
});
