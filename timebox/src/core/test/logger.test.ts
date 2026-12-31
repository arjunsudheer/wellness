import assert from 'node:assert/strict';
import {readdir, readFile, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createTestLogger} from 'tslog/testing';
import {createTimeboxCore} from '../index.js';
import {
	createFileLogger,
	defaultLogsDirectory,
	LOG_FILE_NAMES,
} from '../logger.js';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {
	expectValue,
	parseJsonLines,
	withTemporaryDirectory,
	workflowInput,
} from './helpers.js';

void test('defaultLogsDirectory defaults to ~/.timebox/logs and respects TIMEBOX_LOG_DIR', () => {
	assert.equal(
		defaultLogsDirectory({}),
		path.join(os.homedir(), '.timebox', 'logs'),
	);
	assert.equal(
		// eslint-disable-next-line @typescript-eslint/naming-convention -- Env var key.
		defaultLogsDirectory({TIMEBOX_LOG_DIR: '/custom/logs'}),
		'/custom/logs',
	);
	assert.equal(
		// eslint-disable-next-line @typescript-eslint/naming-convention -- Env var key.
		defaultLogsDirectory({TIMEBOX_LOG_DIR: ' '.repeat(3)}),
		path.join(os.homedir(), '.timebox', 'logs'),
	);
});

void test('createFileLogger separates INFO and ERROR logs into 2 JSONL files', async () => {
	await withTemporaryDirectory(async directory => {
		const logger = createFileLogger(directory);
		logger.info('store.create', {name: 'deep-work'});
		logger.error('store.create.failed', {error: 'Duplicate name'});
		await logger.flush();

		const entries = await readdir(directory);
		assert.deepEqual(entries.toSorted(), [
			LOG_FILE_NAMES.error,
			LOG_FILE_NAMES.info,
		]);

		const infoEntries = parseJsonLines(
			await readFile(path.join(directory, LOG_FILE_NAMES.info), 'utf8'),
		);
		const errorEntries = parseJsonLines(
			await readFile(path.join(directory, LOG_FILE_NAMES.error), 'utf8'),
		);

		assert.equal(infoEntries.length, 1);
		assert.equal(infoEntries[0]?.['level'], 'INFO');
		assert.equal(infoEntries[0]?.['message'], 'store.create');
		assert.equal(infoEntries[0]?.['name'], 'deep-work');
		assert.equal(typeof infoEntries[0]?.['time'], 'string');

		assert.equal(errorEntries.length, 1);
		assert.equal(errorEntries[0]?.['level'], 'ERROR');
		assert.equal(errorEntries[0]?.['message'], 'store.create.failed');
		assert.equal(errorEntries[0]?.['error'], 'Duplicate name');
		assert.equal(typeof errorEntries[0]?.['time'], 'string');
	});
});

void test('createFileLogger contains filesystem errors without corrupting target path', async () => {
	await withTemporaryDirectory(async directory => {
		const blockingFile = path.join(directory, 'not-a-dir');
		await writeFile(blockingFile, 'x', 'utf8');
		const logger = createFileLogger(blockingFile);
		logger.info('noop');
		logger.error('noop');
		await logger.flush();
		assert.equal(await readFile(blockingFile, 'utf8'), 'x');
	});
});

void test('createTimeboxCore logs store and runner INFO and ERROR events via tslog', async () => {
	await withTemporaryDirectory(async directory => {
		const {logger, lines} = createTestLogger({
			minLevel: 'INFO',
			stack: {capture: 'off'},
		});
		const {store, runner} = createTimeboxCore(directory, {
			logger,
			platform: {
				executeAction: async () => ({ok: true, value: undefined}),
				speak: async () => ({ok: true, value: undefined}),
			},
		});

		expectValue(await store.create(workflowInput('Focus')));
		const duplicate = await store.create(workflowInput('Focus'));
		assert.equal(duplicate.ok, false);
		expectValue(await runner.run('focus'));
		runner.setAlerts(false);
		expectValue(runner.stop());
		const stopAgain = runner.stop();
		assert.equal(stopAgain.ok, false);
		runner.quit();

		const records = lines.map(
			line => JSON.parse(line) as Record<string, unknown>,
		);
		const infoRecords = records.filter(entry => entry['level'] === 'INFO');
		const errorRecords = records.filter(entry => entry['level'] === 'ERROR');

		assert.ok(
			infoRecords.some(
				entry =>
					entry['message'] === 'store.create' && entry['name'] === 'focus',
			),
		);
		assert.ok(
			infoRecords.some(
				entry =>
					entry['message'] === 'runner.start' && entry['workflow'] === 'focus',
			),
		);
		assert.ok(
			infoRecords.some(
				entry =>
					entry['message'] === 'runner.set_alerts' &&
					entry['enabled'] === false,
			),
		);
		assert.ok(
			infoRecords.some(
				entry =>
					entry['message'] === 'runner.stop' && entry['workflow'] === 'focus',
			),
		);
		assert.ok(
			infoRecords.some(
				entry =>
					entry['message'] === 'runner.quit' && entry['wasRunning'] === false,
			),
		);

		assert.ok(
			errorRecords.some(entry => entry['message'] === 'store.create.failed'),
		);
		assert.ok(
			errorRecords.some(entry => entry['message'] === 'runner.stop.failed'),
		);
	});
});
