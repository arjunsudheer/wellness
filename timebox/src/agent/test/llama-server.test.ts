import assert from 'node:assert/strict';
import type {ChildProcess, spawn} from 'node:child_process';
import test from 'node:test';
import {
	buildLlamaServeArgs as buildLlamaServeArguments,
	checkModelExists,
	checkServerExists,
	createLlamaCppModel,
	createLlamaServer,
	isLoopbackUrl,
	resolveLlamaBinaryPath,
} from '../llama-server.js';
import {resolveLlamaServerConfig} from '../model.js';

function createFakeChild() {
	let isKilled = false;
	// eslint-disable-next-line @typescript-eslint/no-restricted-types -- Matches Node ChildProcess.exitCode before exit.
	let exitCode: number | null = null;
	const child = {
		get killed() {
			return isKilled;
		},
		get exitCode() {
			return exitCode;
		},
		once() {
			return child;
		},
		kill() {
			isKilled = true;
			exitCode = 0;
			return true;
		},
	};
	return child as unknown as ChildProcess;
}

void test('resolveLlamaServerConfig, resolveLlamaBinaryPath, and createLlamaCppModel use defaults and env overrides', () => {
	assert.deepEqual(resolveLlamaServerConfig({}), {
		baseUrl: 'http://127.0.0.1:9931/v1',
		model: 'gemma-4-e2b',
		apiKey: 'not-needed',
		temperature: 0,
	});
	assert.deepEqual(
		resolveLlamaServerConfig({
			/* eslint-disable @typescript-eslint/naming-convention -- Env var keys. */
			TIMEBOX_LLM_BASE_URL: 'http://localhost:8080/v1///',
			TIMEBOX_LLM_MODEL: 'custom-model',
			TIMEBOX_LLM_API_KEY: 'secret',
			TIMEBOX_LLM_TEMPERATURE: '0.2',
			/* eslint-enable @typescript-eslint/naming-convention */
		}),
		{
			baseUrl: 'http://localhost:8080/v1',
			model: 'custom-model',
			apiKey: 'secret',
			temperature: 0.2,
		},
	);

	assert.equal(
		resolveLlamaBinaryPath({}, '/home/dev', 'linux'),
		'/home/dev/llama.cpp/build/bin/llama',
	);
	assert.equal(
		resolveLlamaBinaryPath(
			// eslint-disable-next-line @typescript-eslint/naming-convention -- Env var key.
			{TIMEBOX_LLAMA_DIR: '/opt/llama/'},
			'/home/dev',
			'win32',
		),
		'/opt/llama/llama.exe',
	);

	const model = createLlamaCppModel({
		baseUrl: 'http://127.0.0.1:9931/v1',
		model: 'gemma-4-e2b',
	});
	assert.equal(model.model, 'gemma-4-e2b');
});

void test('isLoopbackUrl and buildLlamaServeArgs build expected llama serve options', () => {
	assert.equal(isLoopbackUrl('http://127.0.0.1:9931/v1'), true);
	assert.equal(isLoopbackUrl('http://localhost:9931/v1'), true);
	assert.equal(isLoopbackUrl('https://llm.example.com/v1'), false);

	assert.deepEqual(
		buildLlamaServeArguments({
			baseUrl: 'http://127.0.0.1:7777/v1',
			hfRepo: 'org/model:Q4',
		}),
		[
			'serve',
			'-hf',
			'org/model:Q4',
			'--jinja',
			'--host',
			'0.0.0.0',
			'--port',
			'7777',
		],
	);
});

void test('checkServerExists and checkModelExists report missing binary or model clearly', async () => {
	const missingServer = await checkServerExists({
		baseUrl: 'http://127.0.0.1:9931/v1',
		binaryPath: '/missing/llama',
		async fetchImpl() {
			throw new Error('offline');
		},
		async accessImpl() {
			throw new Error('ENOENT');
		},
	});
	assert.equal(missingServer.ok, false);
	assert.match(missingServer.message, /not found/iv);

	const missingModel = await checkModelExists({
		baseUrl: 'http://127.0.0.1:9931/v1',
		model: 'gemma-4-e2b',
		cacheDir: '/empty/cache',
		async fetchImpl() {
			throw new Error('offline');
		},
		readdirImpl: async () => [],
	});
	assert.equal(missingModel.ok, false);
	assert.match(missingModel.message, /not found/iv);

	const missingRemoteModel = await checkModelExists({
		baseUrl: 'https://llm.example.com/v1',
		model: 'gemma-4-e2b',
		async fetchImpl(input) {
			const url =
				typeof input === 'string'
					? input
					: input instanceof URL
						? input.href
						: input.url;
			if (url.endsWith('/health')) {
				return new Response('ok', {status: 200});
			}

			return Response.json(
				{data: [{id: 'other-model'}]},
				{
					status: 200,
				},
			);
		},
	});
	assert.equal(missingRemoteModel.ok, false);
	assert.match(missingRemoteModel.message, /other-model/v);
});

void test('createLlamaServer auto-spawns only when binary and model exist, waits for health, and stops managed child', async () => {
	let isHealthy = false;
	let spawnCount = 0;
	const fakeChild = createFakeChild();

	const server = createLlamaServer({
		baseUrl: 'http://127.0.0.1:9931/v1',
		model: 'gemma-4-e2b',
		binaryPath: '/opt/llama/llama',
		cacheDir: '/cache',
		pollIntervalMs: 5,
		startupTimeoutMs: 1000,
		accessImpl: async () => undefined,
		readdirImpl: async () => ['unsloth_gemma-4-E2B-it-GGUF.gguf'],
		async fetchImpl(input) {
			const url =
				typeof input === 'string'
					? input
					: input instanceof URL
						? input.href
						: input.url;
			if (url.endsWith('/health')) {
				return new Response(isHealthy ? 'ok' : 'down', {
					status: isHealthy ? 200 : 503,
				});
			}

			return Response.json(
				{data: [{id: 'gemma-4-e2b'}]},
				{
					status: 200,
				},
			);
		},
		spawnImpl: (() => {
			spawnCount += 1;
			setTimeout(() => {
				isHealthy = true;
			}, 10);
			return fakeChild;
		}) as unknown as typeof spawn,
	});

	const ready = await server.ensureReady();
	assert.equal(ready.ok, true);
	assert.equal(spawnCount, 1);

	const secondReady = await server.ensureReady();
	assert.equal(secondReady.ok, true);
	assert.equal(spawnCount, 1);

	server.stop();
	assert.equal(fakeChild.killed, true);
});
