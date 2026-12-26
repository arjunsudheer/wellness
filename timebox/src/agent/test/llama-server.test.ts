import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import type {ChildProcess, spawn} from 'node:child_process';
import {
	buildLlamaServeArgs as buildLlamaServeArguments,
	createLlamaServeManager,
	isLoopbackUrl,
} from '../llama-server.js';

function createFakeChild() {
	// eslint-disable-next-line unicorn/prefer-event-target
	const emitter = new EventEmitter() as ChildProcess & {
		stdout: PassThrough;
		stderr: PassThrough;
		killed: boolean;
		// eslint-disable-next-line @typescript-eslint/no-restricted-types -- Matches Node's ChildProcess['exitCode'] contract.
		exitCode: number | null;
		killCalls: string[];
	};
	emitter.stdout = new PassThrough();
	emitter.stderr = new PassThrough();
	emitter.killed = false;
	emitter.exitCode = null;
	emitter.killCalls = [];
	emitter.kill = (signal: NodeJS.Signals | number = 'SIGTERM') => {
		emitter.killed = true;
		emitter.killCalls.push(String(signal));
		return true;
	};

	return emitter;
}

void test('isLoopbackUrl distinguishes loopback addresses from remote endpoints', () => {
	assert.equal(isLoopbackUrl('http://127.0.0.1:9931/v1'), true);
	assert.equal(isLoopbackUrl('http://localhost:9931/v1'), true);
	assert.equal(isLoopbackUrl('http://[::1]:9931/v1'), true);
	assert.equal(isLoopbackUrl('http://192.168.1.50:9931/v1'), false);
	assert.equal(isLoopbackUrl('not a url'), false);
});

void test('buildLlamaServeArgs uses Gemma 4 E2B, --jinja, host 0.0.0.0, and parsed port', () => {
	assert.deepEqual(
		buildLlamaServeArguments({baseUrl: 'http://127.0.0.1:9931/v1'}),
		[
			'serve',
			'-hf',
			'unsloth/gemma-4-E2B-it-GGUF:Q4_K_XL',
			'--jinja',
			'--host',
			'0.0.0.0',
			'--port',
			'9931',
		],
	);
	assert.deepEqual(
		buildLlamaServeArguments({baseUrl: 'http://127.0.0.1:8123/v1'}),
		[
			'serve',
			'-hf',
			'unsloth/gemma-4-E2B-it-GGUF:Q4_K_XL',
			'--jinja',
			'--host',
			'0.0.0.0',
			'--port',
			'8123',
		],
	);
});

void test('createLlamaServeManager skips spawning for remote endpoints and already-running local servers', async () => {
	let isSpawned = false;
	const remoteManager = createLlamaServeManager({
		baseUrl: 'http://10.0.0.5:9931/v1',
		spawnImpl: (() => {
			isSpawned = true;
			return createFakeChild();
		}) as unknown as typeof spawn,
	});
	const remoteReady = await remoteManager.ensureReady();
	assert.equal(remoteReady.ok, true);
	assert.equal(isSpawned, false);

	const existingManager = createLlamaServeManager({
		baseUrl: 'http://127.0.0.1:9931/v1',
		fetchImpl: async () => new Response('ok', {status: 200}),
		spawnImpl: (() => {
			isSpawned = true;
			return createFakeChild();
		}) as unknown as typeof spawn,
	});
	const existingReady = await existingManager.ensureReady();
	assert.equal(existingReady.ok, true);
	assert.equal(isSpawned, false);
	existingManager.stop();
});

void test('createLlamaServeManager spawns once, waits until healthy, and stops the managed child', async () => {
	const fakeChild = createFakeChild();
	const spawnCalls: Array<[string, string[]]> = [];
	let healthCalls = 0;

	const manager = createLlamaServeManager({
		baseUrl: 'http://127.0.0.1:9931/v1',
		binaryPath: '/home/alice/llama.cpp/build/bin/llama',
		pollIntervalMs: 5,
		startupTimeoutMs: 500,
		async fetchImpl() {
			healthCalls += 1;
			return new Response(healthCalls >= 3 ? 'ok' : 'loading', {
				status: healthCalls >= 3 ? 200 : 503,
			});
		},
		spawnImpl: ((command: string, arguments_: readonly string[]) => {
			spawnCalls.push([command, [...arguments_]]);
			return fakeChild;
		}) as unknown as typeof spawn,
	});

	const [first, second] = await Promise.all([
		manager.ensureReady(),
		manager.ensureReady(),
	]);
	assert.equal(first.ok, true);
	assert.equal(second.ok, true);
	assert.equal(spawnCalls.length, 1);
	assert.deepEqual(spawnCalls[0], [
		'/home/alice/llama.cpp/build/bin/llama',
		[
			'serve',
			'-hf',
			'unsloth/gemma-4-E2B-it-GGUF:Q4_K_XL',
			'--jinja',
			'--host',
			'0.0.0.0',
			'--port',
			'9931',
		],
	]);

	manager.stop();
	assert.deepEqual(fakeChild.killCalls, ['SIGTERM']);
});

void test('createLlamaServeManager reports missing binary and early exits cleanly', async () => {
	const errorChild = createFakeChild();
	const missingManager = createLlamaServeManager({
		baseUrl: 'http://127.0.0.1:9931/v1',
		binaryPath: '/missing/llama',
		pollIntervalMs: 5,
		startupTimeoutMs: 200,
		async fetchImpl() {
			throw new Error('ECONNREFUSED');
		},
		spawnImpl: (() => {
			queueMicrotask(() => {
				errorChild.emit('error', new Error('ENOENT'));
			});
			return errorChild;
		}) as unknown as typeof spawn,
	});

	const missing = await missingManager.ensureReady();
	assert.equal(missing.ok, false);
	assert.match(missing.ok ? '' : missing.message, /TIMEBOX_LLAMA_DIR/v);

	const exitChild = createFakeChild();
	const exitManager = createLlamaServeManager({
		baseUrl: 'http://127.0.0.1:9931/v1',
		binaryPath: '/home/alice/llama.cpp/build/bin/llama',
		pollIntervalMs: 5,
		startupTimeoutMs: 200,
		async fetchImpl() {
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
		}) as unknown as typeof spawn,
	});

	const exited = await exitManager.ensureReady();
	assert.equal(exited.ok, false);
	if (exited.ok) {
		return;
	}

	assert.match(exited.message, /exited unexpectedly/iv);
	assert.match(exited.message, /loading weights/v);
	assert.match(exited.message, /model load failed/v);
});

void test('createLlamaServeManager cancels in-flight startup promptly when stopped', async () => {
	const fakeChild = createFakeChild();
	const manager = createLlamaServeManager({
		baseUrl: 'http://127.0.0.1:9931/v1',
		binaryPath: '/home/alice/llama.cpp/build/bin/llama',
		pollIntervalMs: 5000,
		startupTimeoutMs: 10_000,
		async fetchImpl() {
			throw new Error('ECONNREFUSED');
		},
		spawnImpl: (() => fakeChild) as unknown as typeof spawn,
	});

	const start = Date.now();
	const pending = manager.ensureReady();
	await new Promise(resolve => {
		setTimeout(resolve, 20);
	});
	manager.stop();
	const result = await pending;
	const elapsed = Date.now() - start;

	assert.equal(result.ok, false);
	assert.match(result.ok ? '' : result.message, /cancelled/iv);
	assert.ok(elapsed < 1000, `Expected prompt cancellation, took ${elapsed}ms`);
	assert.deepEqual(fakeChild.killCalls, ['SIGTERM']);
});
