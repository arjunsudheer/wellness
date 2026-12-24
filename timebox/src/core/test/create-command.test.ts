import assert from 'node:assert/strict';
import test from 'node:test';
import {WorkflowStore} from '../workflow-store.js';
import {expectValue, withTempDirectory, workflowInput} from './helpers.js';

test('create stores a normalized workflow name', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const created = expectValue(await store.create(workflowInput(' Deep Focus 2 ')));
		assert.equal(created.name, 'deep-focus-2');
	});
});

test('create rejects punctuation in a workflow name', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const invalid = await store.create(workflowInput('deep_focus'));
		assert.equal(invalid.ok, false);
		if (!invalid.ok) assert.match(invalid.message, /Workflow name must use lowercase letters/);
	});
});

test('create rejects duplicate normalized workflow names', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		await store.create(workflowInput('Deep Focus'));
		const duplicate = await store.create(workflowInput(' DEEP   FOCUS '));
		assert.equal(duplicate.ok, false);
		if (!duplicate.ok) assert.equal(duplicate.message, "Workflow 'deep-focus' already exists.");
	});
});
