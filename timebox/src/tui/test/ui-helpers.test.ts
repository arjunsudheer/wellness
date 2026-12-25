import assert from 'node:assert/strict';
import test from 'node:test';
import {helpText} from '../commands.js';
import {buildDivider, buildTranscriptLines, computeScrollbar, wrapMessage} from '../message-box.js';
import {formatMinutes} from '../status-bar.js';
import {formatStatus, formatWorkflowList} from '../workflow-format.js';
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

test('wrapMessage splits single words longer than available width and preserves agent role', () => {
	const lines = wrapMessage({id: 1, role: 'timebox', text: 'a'.repeat(40)}, 24);
	assert.ok(lines.length >= 3);
	assert.equal(lines.map(line => line.text.trim()).join(''), 'a'.repeat(40));

	const agentLines = wrapMessage({id: 2, role: 'agent', text: 'hello world'}, 40);
	assert.equal(agentLines[0]?.role, 'agent');
	assert.equal(agentLines[0]?.first, true);
});

test('buildTranscriptLines appends a non-empty blank line after each timebox or agent response', () => {
	const lines = buildTranscriptLines([
		{id: 1, role: 'timebox', text: 'Status'},
		{id: 2, role: 'you', text: 'first prompt'},
		{id: 3, role: 'agent', text: 'first reply'},
		{id: 4, role: 'you', text: 'second prompt'},
		{id: 5, role: 'timebox', text: 'second reply'},
	], 80);

	assert.deepEqual(
		lines.map(line => (line.text === ' ' ? '<blank>' : `${line.role}:${line.text}`)),
		[
			'timebox:Status',
			'<blank>',
			'you:first prompt',
			'agent:first reply',
			'<blank>',
			'you:second prompt',
			'timebox:second reply',
			'<blank>',
		],
	);
});

test('helpText uses /show and reflects the simplified command set and manual JSON editing instructions', () => {
	const text = helpText();
	assert.match(text, /Workflows:/);
	assert.match(text, /While a workflow is running:/);
	assert.match(text, /Editing workflows:/);
	assert.match(text, /~\/\.timebox\/workflows\/<name>\.json/);
	assert.match(text, /\/show <name>/);
	assert.match(text, /\/create/);
	assert.match(text, /\/delete <name>/);
	assert.match(text, /\/run <name>/);
	assert.match(text, /\/alerts <on\|off>/);
	assert.match(text, /\/stop/);
	assert.match(text, /\/quit/);
	for (const removed of ['/list', '/status', '/edit', '/add ', '/mute', '/unmute']) {
		assert.equal(text.includes(removed), false, `Expected helpText not to include '${removed}'`);
	}
	assert.doesNotMatch(text, /^\/cancel:/m);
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

test('formatWorkflowList includes full details grouped by completion status', () => {
	const formatted = formatWorkflowList([
		workflow({name: 'morning', is_run: true, duration_minutes: 15}),
		workflow({name: 'deep-work', is_run: false, duration_minutes: 45}),
	]);
	assert.match(formatted, /Run today:\nmorning\nStatus: complete\nTime limit: 15 minutes/);
	assert.match(formatted, /Not run yet:\ndeep-work\nStatus: not run\nTime limit: 45 minutes/);
});
