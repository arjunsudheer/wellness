import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import {stripVTControlCharacters} from 'node:util';
import {createElement} from 'react';
import {Box, render} from 'ink';
import type {RunnerStatus} from '../../core/index.js';
import {
	formatMinutes,
	remainingWholeMinutes,
	STATUS_NOTICE_DURATION_MS,
	StatusBar,
} from '../status-bar.js';

/**
Renders a React element to a plain-text string at the specified column width.
*/
async function renderToText(
	element: ReturnType<typeof createElement>,
	columns: number,
): Promise<string> {
	const chunks: string[] = [];
	const stdout = Object.assign(new PassThrough(), {columns, rows: 5});
	stdout.on('data', chunk => {
		chunks.push(String(chunk));
	});

	const instance = render(element, {
		stdout,
		exitOnCtrlC: false,
		patchConsole: false,
		debug: true,
	});
	await instance.waitUntilRenderFlush();
	instance.unmount();
	await instance.waitUntilExit();
	return stripVTControlCharacters(chunks.join(''));
}

void test('formatMinutes rounds up to whole minutes without seconds', () => {
	assert.equal(formatMinutes(0), '0 minutes');
	assert.equal(formatMinutes(1), '1 minute');
	assert.equal(formatMinutes(60), '1 minute');
	assert.equal(formatMinutes(61), '2 minutes');
});

void test('remainingWholeMinutes rounds up and clamps negatives to zero', () => {
	assert.equal(remainingWholeMinutes(-10), 0);
	assert.equal(remainingWholeMinutes(0), 0);
	assert.equal(remainingWholeMinutes(1), 1);
	assert.equal(remainingWholeMinutes(121), 3);
});

void test('StatusBar replaces full row with centered notice and uses 5s duration', async () => {
	assert.equal(STATUS_NOTICE_DURATION_MS, 5000);

	const idleStatus: RunnerStatus = {
		workflow: '',
		remainingSeconds: 0,
		alertsEnabled: true,
		running: false,
	};

	const normal = await renderToText(
		createElement(
			Box,
			{flexDirection: 'column', width: 40},
			createElement(StatusBar, {status: idleStatus}),
		),
		40,
	);
	assert.match(normal, /WORKFLOW/v);
	assert.match(normal, /TIME/v);
	assert.match(normal, /ALERTS/v);

	const notice = 'Unknown command: /xyz';
	const withNotice = await renderToText(
		createElement(
			Box,
			{flexDirection: 'column', width: 40},
			createElement(StatusBar, {status: idleStatus, notice}),
		),
		40,
	);
	assert.doesNotMatch(withNotice, /WORKFLOW/v);
	assert.doesNotMatch(withNotice, /TIME/v);
	assert.doesNotMatch(withNotice, /ALERTS/v);
	const line =
		withNotice.split('\n').find(entry => entry.includes(notice)) ?? '';
	assert.ok(line.includes(notice));
	const leadingSpaces = line.indexOf(notice);
	// Inside width 40 with paddingX={1} (38 inner columns), 21-char notice starts around col 9-10.
	assert.ok(leadingSpaces >= 8);
	assert.ok(leadingSpaces <= 11);
});
