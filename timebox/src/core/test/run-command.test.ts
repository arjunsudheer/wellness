import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
	isWslEnvironment,
	runWorkflow,
	SystemActionExecutor,
} from '../workflow-runner.js';
import {failure, success} from '../result.js';
// eslint-disable-next-line node-test/no-import-test-files
import {workflow} from './helpers.js';

void test('run opens apps, URLs, and files before starting the timer', async () => {
	const events: string[] = [];
	const result = await runWorkflow(
		workflow({
			apps: ['Editor'],
			// eslint-disable-next-line @typescript-eslint/naming-convention
			web_urls: ['https://example.com'],
			files: ['/tmp/notes.md'],
		}),
		async action => {
			events.push(action.type);
			return success(undefined);
		},
		async current => {
			events.push(`wait:${current.name}`);
			return success(undefined);
		},
	);
	assert.equal(result.ok, true);
	assert.deepEqual(events, [
		'open_app',
		'open_url',
		'open_file',
		'wait:deep-work',
	]);
});

void test('run still starts the timer when all optional item lists are empty', async () => {
	let isWaited = false;
	const result = await runWorkflow(
		workflow(),
		async () => {
			assert.fail('no actions expected');
			return success(undefined);
		},
		async () => {
			isWaited = true;
			return success(undefined);
		},
	);
	assert.equal(result.ok, true);
	assert.equal(isWaited, true);
});

void test('system action executor maps actions to the current platform commands', () => {
	assert.deepEqual(
		new SystemActionExecutor('darwin').commandForAction({
			type: 'open_app',
			app: 'Notes',
		}),
		['open', ['-a', 'Notes']],
	);
	assert.deepEqual(
		new SystemActionExecutor('win32').commandForAction({
			type: 'open_url',
			url: 'https://example.com',
		}),
		['explorer.exe', ['https://example.com']],
	);
	assert.deepEqual(
		new SystemActionExecutor('linux').commandForAction({
			type: 'open_file',
			path: '/tmp/notes.md',
		}),
		['xdg-open', ['/tmp/notes.md']],
	);
});

void test('system action executor expands ~/ paths for non-WSL open_file actions', async () => {
	const launched: Array<[string, string[]]> = [];
	const executor = new SystemActionExecutor('linux', false, {
		async spawnDetached(command, arguments_) {
			launched.push([command, arguments_]);
			return success(undefined);
		},
	});

	assert.deepEqual(
		await executor.execute({type: 'open_file', path: '~/notes.md'}),
		success(undefined),
	);
	assert.deepEqual(launched, [
		['xdg-open', [path.join(os.homedir(), 'notes.md')]],
	]);
});

void test('isWslEnvironment detects WSL from env vars or kernel release', () => {
	assert.equal(
		// eslint-disable-next-line @typescript-eslint/naming-convention
		isWslEnvironment({WSL_DISTRO_NAME: 'Ubuntu'}, '6.8.0-generic'),
		true,
	);
	assert.equal(
		// eslint-disable-next-line @typescript-eslint/naming-convention
		isWslEnvironment({WSL_INTEROP: '/run/WSL/1_interop'}, '6.8.0-generic'),
		true,
	);
	assert.equal(isWslEnvironment({}, '5.15.0-microsoft-standard-WSL2'), true);
	assert.equal(isWslEnvironment({}, '4.4.0-Microsoft'), true);
	assert.equal(isWslEnvironment({}, '6.8.0-generic'), false);
});

void test('system action executor maps WSL actions to PowerShell Start-Process with single-quote escaping', () => {
	const wslExecutor = new SystemActionExecutor('linux', true);
	assert.deepEqual(
		wslExecutor.commandForAction({
			type: 'open_app',
			app: "C:\\Program Files\\Bob's App\\app.exe",
		}),
		[
			'powershell.exe',
			[
				'-NoProfile',
				'-NonInteractive',
				'-Command',
				"Start-Process -FilePath 'C:\\Program Files\\Bob''s App\\app.exe'",
			],
		],
	);
	assert.deepEqual(
		wslExecutor.commandForAction({
			type: 'open_url',
			url: "https://example.com/?a=1&b=2%20test&q='hi'",
		}),
		[
			'powershell.exe',
			[
				'-NoProfile',
				'-NonInteractive',
				'-Command',
				"Start-Process -FilePath 'https://example.com/?a=1&b=2%20test&q=''hi'''",
			],
		],
	);
	assert.deepEqual(
		wslExecutor.commandForAction({
			type: 'open_file',
			path: '\\\\wsl.localhost\\Ubuntu\\tmp\\notes.md',
		}),
		[
			'powershell.exe',
			[
				'-NoProfile',
				'-NonInteractive',
				'-Command',
				"Start-Process -FilePath '\\\\wsl.localhost\\Ubuntu\\tmp\\notes.md'",
			],
		],
	);
});

void test('system action executor converts WSL file paths and skips already-Windows paths', async () => {
	const convertedPaths: string[] = [];
	const launched: Array<[string, string[]]> = [];
	const executor = new SystemActionExecutor('linux', true, {
		async wslPathConverter(filePath) {
			convertedPaths.push(filePath);
			return success('\\\\wsl.localhost\\Ubuntu\\tmp\\notes.md');
		},
		async spawnDetached(command, arguments_) {
			launched.push([command, arguments_]);
			return success(undefined);
		},
	});

	assert.deepEqual(
		await executor.execute({type: 'open_file', path: '/tmp/notes.md'}),
		success(undefined),
	);
	assert.deepEqual(
		await executor.execute({
			type: 'open_file',
			path: 'C:\\Users\\me\\notes.md',
		}),
		success(undefined),
	);
	assert.deepEqual(
		await executor.execute({
			type: 'open_file',
			path: '\\\\server\\share\\notes.md',
		}),
		success(undefined),
	);

	assert.deepEqual(convertedPaths, ['/tmp/notes.md']);
	assert.deepEqual(launched, [
		[
			'powershell.exe',
			[
				'-NoProfile',
				'-NonInteractive',
				'-Command',
				"Start-Process -FilePath '\\\\wsl.localhost\\Ubuntu\\tmp\\notes.md'",
			],
		],
		[
			'powershell.exe',
			[
				'-NoProfile',
				'-NonInteractive',
				'-Command',
				"Start-Process -FilePath 'C:\\Users\\me\\notes.md'",
			],
		],
		[
			'powershell.exe',
			[
				'-NoProfile',
				'-NonInteractive',
				'-Command',
				"Start-Process -FilePath '\\\\server\\share\\notes.md'",
			],
		],
	]);
});

void test('system action executor returns WSL path conversion errors without spawning', async () => {
	let isSpawned = false;
	const executor = new SystemActionExecutor('linux', true, {
		wslPathConverter: async () => failure('Could not convert WSL path.'),
		async spawnDetached() {
			isSpawned = true;
			return success(undefined);
		},
	});
	assert.deepEqual(
		await executor.execute({type: 'open_file', path: '/tmp/missing.md'}),
		failure('Could not convert WSL path.'),
	);
	assert.equal(isSpawned, false);
});

void test('run stops at the first action error and does not start the timer', async () => {
	const events: string[] = [];
	const result = await runWorkflow(
		workflow({
			apps: ['Editor'],
			// eslint-disable-next-line @typescript-eslint/naming-convention
			web_urls: ['https://example.com'],
			files: ['/tmp/file'],
		}),
		async action => {
			events.push(action.type);
			return action.type === 'open_url'
				? failure('Could not open URL.')
				: success(undefined);
		},
		async () => {
			events.push('timer');
			return success(undefined);
		},
	);
	assert.deepEqual(result, {ok: false, message: 'Could not open URL.'});
	assert.deepEqual(events, ['open_app', 'open_url']);
});
