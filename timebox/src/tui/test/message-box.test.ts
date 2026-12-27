import assert from 'node:assert/strict';
import test from 'node:test';
import {
	buildDivider,
	buildTranscriptLines,
	computeScrollbar,
	wrapMessage,
} from '../message-box.js';

void test('computeScrollbar returns undefined when content fits and tracks scroll position on overflow', () => {
	assert.equal(computeScrollbar(10, 20, 0), undefined);
	assert.equal(computeScrollbar(20, 20, 0), undefined);

	const atBottom = computeScrollbar(40, 20, 0);
	assert.deepEqual(atBottom, {top: 10, height: 10});

	const atTop = computeScrollbar(40, 20, 20);
	assert.deepEqual(atTop, {top: 0, height: 10});

	const clamped = computeScrollbar(40, 20, 999);
	assert.deepEqual(clamped, {top: 0, height: 10});
});

void test('buildDivider stays within terminal width and shows scroll hints only on overflow', () => {
	assert.equal(buildDivider(40, 0, 0), '─'.repeat(38));
	const overflowBottom = buildDivider(60, 10, 0);
	assert.equal(overflowBottom.length, 58);
	assert.match(overflowBottom, /scroll/v);
	const overflowScrolled = buildDivider(60, 10, 4);
	assert.equal(overflowScrolled.length, 58);
	assert.match(overflowScrolled, /4 more below/v);
});

void test('wrapMessage splits single words longer than available width and preserves agent role', () => {
	const lines = wrapMessage({id: 1, role: 'timebox', text: 'a'.repeat(40)}, 24);
	assert.ok(lines.length >= 3);
	assert.equal(lines.map(line => line.text.trim()).join(''), 'a'.repeat(40));

	const agentLines = wrapMessage(
		{id: 2, role: 'agent', text: 'hello world'},
		40,
	);
	assert.equal(agentLines[0]?.role, 'agent');
	assert.equal(agentLines[0]?.first, true);

	const indented = wrapMessage(
		{id: 3, role: 'agent', text: '  alpha   beta\n    gamma'},
		40,
	);
	assert.deepEqual(
		indented.map(line => line.text),
		['  alpha   beta', '            gamma'],
	);

	const emoji = wrapMessage({id: 4, role: 'agent', text: '🚀'.repeat(12)}, 18);
	assert.equal(emoji.map(line => line.text.trim()).join(''), '🚀'.repeat(12));

	const bold = wrapMessage(
		{
			id: 5,
			role: 'timebox',
			text: 'Heading\nHeading',
			boldLineNumbers: new Set([0]),
		},
		40,
	);
	assert.equal(bold[0]?.bold, true);
	assert.equal(bold[1]?.bold, false);
});

void test('buildTranscriptLines appends a non-empty blank line after each timebox or agent response', () => {
	const lines = buildTranscriptLines(
		[
			{id: 1, role: 'timebox', text: 'Status'},
			{id: 2, role: 'you', text: 'first prompt'},
			{id: 3, role: 'agent', text: 'first reply'},
			{id: 4, role: 'you', text: 'second prompt'},
			{id: 5, role: 'timebox', text: 'second reply'},
		],
		80,
	);

	assert.deepEqual(
		lines.map(line =>
			line.text === ' ' ? '<blank>' : `${line.role}:${line.text}`,
		),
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
