import assert from 'node:assert/strict';
import test from 'node:test';
import {stripVTControlCharacters} from 'node:util';
import {useState} from 'react';
import {render} from 'ink-testing-library';
import {InputBox} from '../input-box.js';

/**
Controlled test harness mirroring `App`'s `InputBox` props.
*/
function Harness({
	initialValue = '',
	onSubmit,
	onTab,
}: {
	initialValue?: string;
	onSubmit: (value: string) => void;
	onTab: (value: string) => void;
}) {
	const [value, setValue] = useState(initialValue);
	return (
		<InputBox
			value={value}
			placeholder="Type a /command"
			onChange={setValue}
			onSubmit={onSubmit}
			onTab={onTab}
		/>
	);
}

/**
Allows Ink and React effects to flush after writing to mock stdin.
*/
async function flush(): Promise<void> {
	await new Promise(resolve => {
		setTimeout(resolve, 10);
	});
}

void test('InputBox renders placeholder, handles typing/backspace, and submits on Enter', async () => {
	const submitted: string[] = [];
	const view = render(
		<Harness
			onSubmit={value => {
				submitted.push(value);
			}}
			onTab={() => {
				// Unused in this test.
			}}
		/>,
	);
	try {
		assert.match(
			stripVTControlCharacters(view.lastFrame() ?? ''),
			/Type a \/command/v,
		);

		view.stdin.write('/runx');
		await flush();
		view.stdin.write('\u{7F}');
		await flush();
		assert.match(stripVTControlCharacters(view.lastFrame() ?? ''), /\/run/v);

		view.stdin.write('\r');
		await flush();
		assert.deepEqual(submitted, ['/run']);
		assert.match(
			stripVTControlCharacters(view.lastFrame() ?? ''),
			/Type a \/command/v,
		);
	} finally {
		view.unmount();
	}
});

void test('InputBox triggers onTab only on plain Tab without inserting a tab character', async () => {
	const tabValues: string[] = [];
	const view = render(
		<Harness
			initialValue="/ru"
			onSubmit={() => {
				// Unused in this test.
			}}
			onTab={value => {
				tabValues.push(value);
			}}
		/>,
	);
	try {
		// Plain Tab triggers callback with current draft.
		view.stdin.write('\t');
		await flush();
		assert.deepEqual(tabValues, ['/ru']);
		assert.doesNotMatch(
			stripVTControlCharacters(view.lastFrame() ?? ''),
			/\t/v,
		);

		// Shift+Tab is ignored and does not insert a tab character.
		view.stdin.write('\u{1B}[Z');
		await flush();
		assert.deepEqual(tabValues, ['/ru']);
		assert.doesNotMatch(
			stripVTControlCharacters(view.lastFrame() ?? ''),
			/\t/v,
		);
	} finally {
		view.unmount();
	}
});
