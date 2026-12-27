import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createTimeboxCore} from '../index.js';
import {
	createFileLogger,
	defaultLogsDirectory,
	formatLogLine,
	LOG_FILE_NAMES,
	truncateForLog,
} from '../logger.js';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {expectValue, withTemporaryDirectory, workflowInput} from './helpers.js';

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

void test('formatLogLine and truncateForLog produce single-line structured entries', () => {
	assert.equal(truncateForLog('line 1\n  line 2'), 'line 1 line 2');
	assert.equal(truncateForLog('abcdef', 4), 'abcd...(truncated)');

	const line = formatLogLine(
		'info',
		'backend',
		'store.create',
		{
			name: 'deep-work',
			durationMinutes: 25,
			note: 'hello world',
			skip: undefined,
		},
		'2026-12-27T00:00:00.000Z',
	);
	assert.equal(
		line,
		'2026-12-27T00:00:00.000Z INFO  [backend] store.create - name=deep-work durationMinutes=25 note="hello world"',
	);
});

void test('createFileLogger separates info, error, and agent traces into 3 files', async () => {
	await withTemporaryDirectory(async directory => {
		const logger = createFileLogger(directory);
		logger.info('frontend', 'app.start', {rows: 24});
		logger.error('backend', 'store.create.failed', {error: 'Duplicate name'});
		logger.trace({
			traceId: 'abc123def456',
			event: 'prompt.start',
			fields: {promptChars: 12},
		});
		logger.trace({
			traceId: 'abc123def456',
			event: 'tool.call.request',
			fields: {tool: 'show_workflow'},
		});
		logger.trace({
			traceId: 'abc123def456',
			event: 'prompt.error',
			level: 'error',
			fields: {error: 'boom'},
		});

		const infoText = await readFile(
			path.join(directory, LOG_FILE_NAMES.info),
			'utf8',
		);
		const errorText = await readFile(
			path.join(directory, LOG_FILE_NAMES.error),
			'utf8',
		);
		const tracesText = await readFile(
			path.join(directory, LOG_FILE_NAMES.traces),
			'utf8',
		);

		assert.match(infoText, /INFO\s+\[frontend\] app\.start - rows=24/v);
		assert.doesNotMatch(infoText, /store\.create\.failed/v);
		assert.doesNotMatch(infoText, /prompt\.start/v);

		assert.match(
			errorText,
			/ERROR \[backend\] store\.create\.failed - error="Duplicate name"/v,
		);
		assert.doesNotMatch(errorText, /app\.start/v);

		assert.match(
			tracesText,
			/INFO\s+\[agent\] agent\.invocation \[abc123def456\] - prompt\.start - promptChars=12/v,
		);
		assert.match(
			tracesText,
			/INFO\s+\[agent\] agent\.trace \[abc123def456\] - tool\.call\.request - tool=show_workflow/v,
		);
		assert.match(
			tracesText,
			/ERROR \[agent\] agent\.invocation \[abc123def456\] - prompt\.error - error=boom/v,
		);
	});
});

void test('createFileLogger swallows filesystem errors when target path is not a directory', async () => {
	await withTemporaryDirectory(async directory => {
		const blockingFile = path.join(directory, 'not-a-dir');
		await writeFile(blockingFile, 'x', 'utf8');
		const logger = createFileLogger(blockingFile);
		logger.info('backend', 'noop');
		logger.error('backend', 'noop');
		logger.trace({traceId: '1', event: 'prompt.start'});
		assert.equal(await readFile(blockingFile, 'utf8'), 'x');
	});
});

void test('createTimeboxCore logs store and runner info and error events', async () => {
	await withTemporaryDirectory(async directory => {
		const logDirectory = path.join(directory, 'logs');
		const dataDirectory = path.join(directory, 'workflows');
		const logger = createFileLogger(logDirectory);
		const {store, runner} = createTimeboxCore(dataDirectory, {
			logger,
			executeAction: async () => ({ok: true, value: undefined}),
			speak() {
				// No-op in test.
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

		const infoText = await readFile(
			path.join(logDirectory, LOG_FILE_NAMES.info),
			'utf8',
		);
		const errorText = await readFile(
			path.join(logDirectory, LOG_FILE_NAMES.error),
			'utf8',
		);

		assert.match(infoText, /\[backend\] store\.create - name=focus/v);
		assert.match(infoText, /\[backend\] runner\.start - workflow=focus/v);
		assert.match(infoText, /\[backend\] runner\.set_alerts - enabled=false/v);
		assert.match(infoText, /\[backend\] runner\.stop - workflow=focus/v);
		assert.match(infoText, /\[backend\] runner\.quit - wasRunning=false/v);

		assert.match(errorText, /\[backend\] store\.create\.failed/v);
		assert.match(errorText, /\[backend\] runner\.stop\.failed/v);
	});
});
