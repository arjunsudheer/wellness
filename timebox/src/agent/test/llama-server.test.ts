import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import type {ChildProcess} from 'node:child_process';
import {buildLlamaServeArgs, createLlamaServeManager, isLoopbackUrl} from '../llama-server.js';

function createFakeChild() {
	const emitter = new EventEmitter() as ChildProcess & {
		stdout: PassThrough;
		stderr: PassThrough;
		killed: boolean;
		exitCode: number | null;
		killCalls: string[];
	};
	emitter.stdout = new PassThrough();
	emitter.stderr = new PassThrough();
	emitter.killed = false;
	emitter.exitCode = null;
	emitter.killCalls = [];
	emitter.kill = ((signal?: NodeJS.Signals | number) => {
		emitter.killed = true;
		emitter.killCalls.push(String(signal ?? 'SIGTERM'));
		return true;
	}) as ChildProcess['kill'];
	return emitter;
}

test('isLoopbackUrl distinguishes loopback addresses from remote endpoints', () => {
	assert.equal(isLoopbackUrl('http://127.0.0.1:9931/v1'), true);
	assert.equal(isLoopbackUrl('http://localhost:9931/v1'), true);
	assert.equal(isLoopbackUrl('http://[::1]:9931/v1'), true);
	assert.equal(isLoopbackUrl('http://192.168.1.50:9931/v1'), false);
	assert.equal(isLoopbackUrl('not a url'), false);
});

test('buildLlamaServeArgs uses Gemma 4 E2B, --jinja, host 0.0.0.0, and parsed port', () => {
	assert.deepEqual(
		buildLlamaServeArgs({baseUrl: 'http://127.0.0.1:9931/v1'}),
		['serve', '-hf', 'unsloth/gemma-4-E2B-it-GGUF:Q4_K_XL', '--jinja', '--host', '0.0.0.0', '--port', '9931'],
	);
	assert.deepEqual(
		buildLlamaServeArgs({baseUrl: 'http://127.0.0.1:8123/v1'}),
		['serve', '-hf', 'unsloth/gemma-4-E2B-it-GGUF:Q4_K_XL', '--jinja', '--host', '0.0.0.0', '--port', '8123'],
	);
});

test('createLlamaServeManager skips spawning for remote endpoints and already-running local servers', async () => {
	let spawned = false;
	const remoteManager = createLlamaServeManager({
		baseUrl: 'http://10.0.0.5:9931/v1',
		spawnImpl: (() => {
			spawned = true;
			return createFakeChild();
		}) as unknown as typeof import('node:child_process').spawn,
	});
	assert.equal((await remoteManager.ensureReady()).ok, true);
	assert.equal(spawned, false);

	const existingManager = createLlamaServeManager({
		baseUrl: 'http://127.0.0.1:9931/v1',
		fetchImpl: async () => new Response('ok', {status: 200}),
		spawnImpl: (() => {
			spawned = true;
			return createFakeChild();
		}) as unknown as typeof import('node:child_process').spawn,
	});
	assert.equal((await existingManager.ensureReady()).ok, true);
	assert.equal(spawned, false);
	existingManager.stop();
});

test('createLlamaServeManager spawns once, waits until healthy, and stops the managed child', async () => {
	const fakeChild = createFakeChild();
	const spawnCalls: Array<[string, string[]]> = [];
	let healthCalls = 0;

	const manager = createLlamaServeManager({
		baseUrl: 'http://127.0.0.1:9931/v1',
		binaryPath: '/home/alice/llama.cpp/build/bin/llama',
		pollIntervalMs: 5,
		startupTimeoutMs: 500,
		fetchImpl: async () => {
			healthCalls += 1;
			return new Response(healthCalls >= 3 ? 'ok' : 'loading', {status: healthCalls >= 3 ? 200 : 503});
		},
		spawnImpl: ((command: string, args: readonly string[]) => {
			spawnCalls.push([command, [...args]]);
			return fakeChild;
		}) as unknown as typeof import('node:child_process').spawn,
	});

	const [first, second] = await Promise.all([manager.ensureReady(), manager.ensureReady()]);
	assert.equal(first.ok, true);
	assert.equal(second.ok, true);
	assert.equal(spawnCalls.length, 1);
	assert.deepEqual(spawnCalls[0], [
		'/home/alice/llama.cpp/build/bin/llama',
		['serve', '-hf', 'unsloth/gemma-4-E2B-it-GGUF:Q4_K_XL', '--jinja', '--host', '0.0.0.0', '--port', '9931'],
	]);

	manager.stop();
	assert.deepEqual(fakeChild.killCalls, ['SIGTERM']);
});

test('createLlamaServeManager reports missing binary and early exits cleanly', async () => {
	const errorChild = createFakeChild();
	const missingManager = createLlamaServeManager({
		baseUrl: 'http://127.0.0.1:9931/v1',
		binaryPath: '/missing/llama',
		pollIntervalMs: 5,
		startupTimeoutMs: 200,
		fetchImpl: async () => {
			throw new Error('ECONNREFUSED');
		},
		spawnImpl: (() => {
			queueMicrotask(() => errorChild.emit('error', new Error('ENOENT')));
			return errorChild;
		}) as unknown as typeof import('node:child_process').spawn,
	});

	const missing = await missingManager.ensureReady();
	assert.equal(missing.ok, false);
	if (!missing.ok) assert.match(missing.message, /TIMEBOX_LLAMA_DIR/);

	const exitChild = createFakeChild();
	const exitManager = createLlamaServeManager({
		baseUrl: 'http://127.0.0.1:9931/v1',
		binaryPath: '/home/alice/llama.cpp/build/bin/llama',
		pollIntervalMs: 5,
		startupTimeoutMs: 200,
		fetchImpl: async () => {
			throw new Error('ECONNREFUSED');
		},
		spawnImpl: (() => {
			queueMicrotask(() => {
				exitChild.stdout.write('loading weights');
				exitChild.stderr.write('model load failed');
				exitChild.exitCode = 1;
				exitChild.emit('exit', 1, null);
			});
			return exitChild;
		}) as unknown as typeof import('node:child_process').spawn,
	});

	const exited = await exitManager.ensureReady();
	assert.equal(exited.ok, false);
	if (!exited.ok) {
		assert.match(exited.message, /exited unexpectedly/i);
		assert.match(exited.message, /loading weights/);
		assert.match(exited.message, /model load failed/);
	}
});
