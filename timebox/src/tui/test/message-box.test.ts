import assert from 'node:assert/strict';
import test from 'node:test';
import {stripVTControlCharacters} from 'node:util';
import {createElement} from 'react';
import {render} from 'ink-testing-library';
import {
	buildDivider,
	buildTranscriptLines,
	computeScrollbar,
	MessageBox,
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

void test('wrapMessage splits single words longer than available width and preserves whitespace', () => {
	const lines = wrapMessage({id: 1, role: 'timebox', text: 'a'.repeat(40)}, 24);
	assert.ok(lines.length >= 3);
	assert.equal(lines.map(line => line.text.trim()).join(''), 'a'.repeat(40));

	const youLines = wrapMessage({id: 2, role: 'you', text: 'hello world'}, 40);
	assert.equal(youLines[0]?.role, 'you');
	assert.equal(youLines[0]?.first, true);

	const indented = wrapMessage(
		{id: 3, role: 'timebox', text: '  alpha   beta\n    gamma'},
		40,
	);
	assert.deepEqual(
		indented.map(line => line.text),
		['  alpha   beta', '              gamma'],
	);

	const emoji = wrapMessage(
		{id: 4, role: 'timebox', text: '🚀'.repeat(12)},
		18,
	);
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

void test('buildTranscriptLines appends a non-empty blank line after each timebox response', () => {
	const lines = buildTranscriptLines(
		[
			{id: 1, role: 'timebox', text: 'Status'},
			{id: 2, role: 'you', text: '/show'},
			{id: 3, role: 'timebox', text: 'first reply'},
			{id: 4, role: 'you', text: '/help'},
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
			'you:/show',
			'timebox:first reply',
			'<blank>',
			'you:/help',
			'timebox:second reply',
			'<blank>',
		],
	);
});

void test('MessageBox scrolls transcript on arrow keys via ink-testing-library', async () => {
	const messages = Array.from({length: 6}, (_, index) => ({
		id: index + 1,
		role: 'you' as const,
		text: `line-${index + 1}`,
	}));
	const view = render(
		createElement(MessageBox, {
			messages,
			columns: 40,
			viewportHeight: 3,
			allowHomeEndScroll: true,
		}),
	);
	try {
		const initial = stripVTControlCharacters(view.lastFrame() ?? '');
		assert.match(initial, /line-6/v);
		assert.doesNotMatch(initial, /line-1/v);

		// Up arrow scrolls up by one line.
		view.stdin.write('\u{1B}[A');
		await new Promise(resolve => {
			setTimeout(resolve, 10);
		});
		const scrolled = stripVTControlCharacters(view.lastFrame() ?? '');
		assert.match(scrolled, /1 more below/v);
		assert.doesNotMatch(scrolled, /line-6/v);
	} finally {
		view.unmount();
	}
});
