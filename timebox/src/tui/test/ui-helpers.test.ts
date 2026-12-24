import assert from 'node:assert/strict';
import test from 'node:test';
import {buildDivider, computeScrollbar, formatMinutes, formatStatus, helpText, wrapMessage} from '../app.js';
import {workflow} from '../../core/test/helpers.js';

test('formatMinutes rounds up to whole minutes without seconds', () => {
	assert.equal(formatMinutes(1800), '30 minutes');
	assert.equal(formatMinutes(1799), '30 minutes');
	assert.equal(formatMinutes(1741), '30 minutes');
	assert.equal(formatMinutes(1740), '29 minutes');
	assert.equal(formatMinutes(60), '1 minute');
	assert.equal(formatMinutes(1), '1 minute');
	assert.equal(formatMinutes(0), '0 minutes');
	assert.equal(formatMinutes(-5), '0 minutes');
});

test('computeScrollbar returns undefined when content fits and tracks scroll position on overflow', () => {
	assert.equal(computeScrollbar(10, 20, 0), undefined);
	assert.equal(computeScrollbar(20, 20, 0), undefined);

	const atBottom = computeScrollbar(40, 20, 0);
	assert.deepEqual(atBottom, {top: 10, height: 10});

	const atTop = computeScrollbar(40, 20, 20);
	assert.deepEqual(atTop, {top: 0, height: 10});

	const clamped = computeScrollbar(40, 20, 999);
	assert.deepEqual(clamped, {top: 0, height: 10});
});

test('buildDivider stays within terminal width and shows scroll hints only on overflow', () => {
	assert.equal(buildDivider(40, 0, 0), '─'.repeat(38));
	const overflowBottom = buildDivider(60, 10, 0);
	assert.equal(overflowBottom.length, 58);
	assert.match(overflowBottom, /scroll/);
	const overflowScrolled = buildDivider(60, 10, 4);
	assert.equal(overflowScrolled.length, 58);
	assert.match(overflowScrolled, /4 more below/);
});

test('wrapMessage splits single words longer than available width', () => {
	const lines = wrapMessage({id: 1, role: 'timebox', text: 'a'.repeat(40)}, 24);
	assert.ok(lines.length >= 3);
	assert.equal(lines.map(line => line.text.trim()).join(''), 'a'.repeat(40));
});

test('wrapMessage marks only matching lines as bold', () => {
	const lines = wrapMessage(
		{id: 2, role: 'timebox', text: 'Workflows:\n/list: See all workflows.', boldLines: new Set(['Workflows:'])},
		60,
	);
	assert.equal(lines[0]?.bold, true);
	assert.equal(lines[1]?.bold, false);
});

test('helpText uses plain language without internal implementation terms', () => {
	const text = helpText();
	assert.doesNotMatch(text, /normalized|JSON|five prompts|rejected immediately/i);
	assert.match(text, /Workflows:/);
	assert.match(text, /While a workflow is running:/);
	assert.match(text, /\/show <name>/);
	assert.match(text, /sent to the agent/i);
	for (const command of ['/list', '/status', '/show', '/create', '/edit', '/delete', '/run', '/mute', '/unmute', '/add', '/stop', '/cancel', '/quit']) {
		assert.match(text, new RegExp(command));
	}
});

test('formatStatus groups workflows by whether they have been run today', () => {
	assert.equal(formatStatus([
		workflow({name: 'morning', is_run: true}),
		workflow({name: 'deep-work', is_run: false}),
	]), [
		'Run today:',
		'- morning',
		'',
		'Not run yet:',
		'- deep-work',
	].join('\n'));
	assert.equal(formatStatus([workflow({name: 'deep-work', is_run: false})]), [
		'Run today:',
		'(none)',
		'',
		'Not run yet:',
		'- deep-work',
	].join('\n'));
});
