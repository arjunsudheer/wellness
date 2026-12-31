import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
	createWorkflowPlatform,
	LinuxPlatform,
	MacPlatform,
	WslPlatform,
} from '../platform.js';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {expectValue} from './helpers.js';

void test('createWorkflowPlatform selects Linux, macOS, and WSL implementations', () => {
	assert.ok(createWorkflowPlatform('linux', false) instanceof LinuxPlatform);
	assert.ok(createWorkflowPlatform('linux', true) instanceof WslPlatform);
	assert.ok(createWorkflowPlatform('darwin', false) instanceof MacPlatform);
});

void test('LinuxPlatform launches apps/URLs/files with xdg-open and falls back across speech commands', async () => {
	const calls: Array<[string, string[]]> = [];
	const platform = new LinuxPlatform(async (command, arguments_) => {
		calls.push([command, arguments_]);
		return command === 'spd-say'
			? {ok: false, message: 'spd-say missing'}
			: {ok: true, value: undefined};
	});

	expectValue(await platform.executeAction({type: 'open_app', app: 'notes'}));
	expectValue(
		await platform.executeAction({
			type: 'open_url',
			url: 'https://example.com',
		}),
	);
	expectValue(
		await platform.executeAction({type: 'open_file', path: '~/doc.md'}),
	);
	expectValue(await platform.speak('Hello'));

	assert.deepEqual(calls, [
		['notes', []],
		['xdg-open', ['https://example.com']],
		['xdg-open', [path.join(os.homedir(), 'doc.md')]],
		['spd-say', ['Hello']],
		['espeak-ng', ['Hello']],
	]);
});

void test('MacPlatform launches items with open and speaks with say', async () => {
	const calls: Array<[string, string[]]> = [];
	const platform = new MacPlatform(async (command, arguments_) => {
		calls.push([command, arguments_]);
		return {ok: true, value: undefined};
	});

	expectValue(await platform.executeAction({type: 'open_app', app: 'Notes'}));
	expectValue(
		await platform.executeAction({
			type: 'open_url',
			url: 'https://example.com',
		}),
	);
	expectValue(
		await platform.executeAction({type: 'open_file', path: '~/doc.md'}),
	);
	expectValue(await platform.speak('Hi'));

	assert.deepEqual(calls, [
		['open', ['-a', 'Notes']],
		['open', ['https://example.com']],
		['open', [path.join(os.homedir(), 'doc.md')]],
		['say', ['Hi']],
	]);
});

void test('WslPlatform converts Linux paths, passes Windows paths through, and quotes PowerShell arguments', async () => {
	const calls: Array<[string, string[]]> = [];
	const convertedInputs: string[] = [];
	const platform = new WslPlatform(
		async (command, arguments_) => {
			calls.push([command, arguments_]);
			return {ok: true, value: undefined};
		},
		async filePath => {
			convertedInputs.push(filePath);
			return {ok: true, value: "C:\\Converted\\note's.md"};
		},
	);

	expectValue(await platform.executeAction({type: 'open_app', app: 'notepad'}));
	expectValue(
		await platform.executeAction({
			type: 'open_url',
			url: 'https://example.com',
		}),
	);
	expectValue(
		await platform.executeAction({
			type: 'open_file',
			path: "C:\\Work\\file's.txt",
		}),
	);
	expectValue(
		await platform.executeAction({
			type: 'open_file',
			path: "/home/me/note's.md",
		}),
	);
	expectValue(await platform.speak("It's time"));

	assert.deepEqual(convertedInputs, ["/home/me/note's.md"]);
	assert.equal(calls.length, 5);
	assert.ok(calls.every(([command]) => command === 'powershell.exe'));
	assert.match(
		calls[0]?.[1].at(-1) ?? '',
		/Start-Process -FilePath 'notepad'/v,
	);
	assert.match(
		calls[1]?.[1].at(-1) ?? '',
		/Start-Process -FilePath 'https:\/\/example\.com'/v,
	);
	assert.match(
		calls[2]?.[1].at(-1) ?? '',
		/Start-Process -FilePath 'C:\\Work\\file''s\.txt'/v,
	);
	assert.match(
		calls[3]?.[1].at(-1) ?? '',
		/Start-Process -FilePath 'C:\\Converted\\note''s\.md'/v,
	);
	assert.match(calls[4]?.[1].at(-1) ?? '', /Speak\('It''s time'\)/v);
});

void test('WslPlatform returns path conversion errors without spawning PowerShell', async () => {
	let isSpawned = false;
	const platform = new WslPlatform(
		async () => {
			isSpawned = true;
			return {ok: true, value: undefined};
		},
		async () => ({ok: false, message: 'wslpath failed'}),
	);

	const result = await platform.executeAction({
		type: 'open_file',
		path: '/tmp/missing.txt',
	});
	assert.deepEqual(result, {ok: false, message: 'wslpath failed'});
	assert.equal(isSpawned, false);
});
