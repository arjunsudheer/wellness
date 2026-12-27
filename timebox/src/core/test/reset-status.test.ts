import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import {WorkflowStore} from '../workflow-store.js';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {expectValue, withTemporaryDirectory, workflowInput} from './helpers.js';

void test('reset-status script resets all workflows marked as run back to false', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		expectValue(await store.create(workflowInput('Morning')));
		expectValue(await store.create(workflowInput('Evening')));
		expectValue(await store.setRunStatus(true, 'morning'));

		const scriptPath = path.resolve('dist/core/reset-status.js');
		await new Promise<void>((resolve, reject) => {
			execFile(
				process.execPath,
				[scriptPath],
				// eslint-disable-next-line @typescript-eslint/naming-convention -- Env var key.
				{env: {...process.env, TIMEBOX_DATA_DIR: directory}},
				error => {
					if (error) {
						reject(new Error(error.message));
						return;
					}

					resolve();
				},
			);
		});

		const workflows = expectValue(await store.show());
		assert.deepEqual(
			workflows.map(item => [item.name, item.is_run]),
			[
				['evening', false],
				['morning', false],
			],
		);
	});
});
