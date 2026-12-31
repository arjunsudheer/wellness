import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import {LOG_FILE_NAMES} from '../logger.js';
import {WorkflowStore} from '../workflow-store.js';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {
	expectValue,
	parseJsonLines,
	withTemporaryDirectory,
	workflowInput,
} from './helpers.js';

void test('reset-status script resets all workflows marked as run back to false', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		expectValue(await store.create(workflowInput('Morning')));
		expectValue(await store.create(workflowInput('Evening')));
		expectValue(await store.setRunStatus(true, 'morning'));

		const logDirectory = path.join(directory, 'logs');
		const scriptPath = path.resolve('dist/core/reset-status.js');
		await new Promise<void>((resolve, reject) => {
			execFile(
				process.execPath,
				[scriptPath],
				{
					env: {
						...process.env,
						// eslint-disable-next-line @typescript-eslint/naming-convention -- Env var keys.
						TIMEBOX_DATA_DIR: directory,
						// eslint-disable-next-line @typescript-eslint/naming-convention -- Env var keys.
						TIMEBOX_LOG_DIR: logDirectory,
					},
				},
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

		const infoText = await readFile(
			path.join(logDirectory, LOG_FILE_NAMES.info),
			'utf8',
		);
		const infoEntries = parseJsonLines(infoText);
		assert.ok(
			infoEntries.some(entry => entry['message'] === 'reset_status.start'),
		);
		assert.ok(
			infoEntries.some(
				entry =>
					entry['message'] === 'reset_status.complete' &&
					entry['updatedCount'] === 1,
			),
		);
	});
});
