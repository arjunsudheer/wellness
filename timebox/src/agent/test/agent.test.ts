import assert from 'node:assert/strict';
import test from 'node:test';
import {FakeToolCallingModel} from 'langchain';
import {failure, success} from '../../core/result.js';
import type {TimerSnapshot} from '../../core/index.js';
import {WorkflowStore} from '../../core/workflow-store.js';
// eslint-disable-next-line node-test/no-import-test-files
import {expectValue, withTemporaryDirectory} from '../../core/test/helpers.js';
import {createTimeboxAgent} from '../agent.js';
import {
	createLlamaCppModel,
	DEFAULT_LLM_BASE_URL,
	DEFAULT_LLM_MODEL,
	resolveLlamaBinaryPath,
	resolveLlamaInstallDir as resolveLlamaInstallDirectory,
	resolveLlamaServerConfig,
} from '../model.js';
import type {WorkflowAgentEvent} from '../tools.js';

void test('resolveLlamaServerConfig defaults to local llama.cpp Gemma 4 E2B and honors env overrides', () => {
	assert.deepEqual(resolveLlamaServerConfig({}), {
		baseUrl: DEFAULT_LLM_BASE_URL,
		model: DEFAULT_LLM_MODEL,
		apiKey: 'not-needed',
		temperature: 0,
	});

	assert.deepEqual(
		resolveLlamaServerConfig({
			/* eslint-disable @typescript-eslint/naming-convention -- Matches external TIMEBOX_LLM_* environment variable contract. */
			TIMEBOX_LLM_BASE_URL: 'http://localhost:9090/v1///',
			TIMEBOX_LLM_MODEL: 'gemma-4-e2b-it-q4',
			TIMEBOX_LLM_API_KEY: 'local-key',
			TIMEBOX_LLM_TEMPERATURE: '0.2',
			/* eslint-enable @typescript-eslint/naming-convention */
		}),
		{
			baseUrl: 'http://localhost:9090/v1',
			model: 'gemma-4-e2b-it-q4',
			apiKey: 'local-key',
			temperature: 0.2,
		},
	);

	assert.equal(
		// eslint-disable-next-line @typescript-eslint/naming-convention
		resolveLlamaServerConfig({TIMEBOX_LLM_TEMPERATURE: 'invalid'}).temperature,
		0,
	);
});

void test('resolveLlamaInstallDir and resolveLlamaBinaryPath default to $HOME/llama.cpp/build/bin and honor TIMEBOX_LLAMA_DIR', () => {
	assert.equal(
		resolveLlamaInstallDirectory({}, '/home/alice'),
		'/home/alice/llama.cpp/build/bin',
	);
	assert.equal(
		resolveLlamaBinaryPath({}, '/home/alice', 'linux'),
		'/home/alice/llama.cpp/build/bin/llama',
	);
	assert.equal(
		resolveLlamaBinaryPath({}, '/home/alice', 'win32'),
		'/home/alice/llama.cpp/build/bin/llama.exe',
	);
	assert.equal(
		resolveLlamaInstallDirectory(
			// eslint-disable-next-line @typescript-eslint/naming-convention
			{TIMEBOX_LLAMA_DIR: '/opt/llama///'},
			'/home/alice',
		),
		'/opt/llama',
	);
	assert.equal(
		resolveLlamaBinaryPath(
			// eslint-disable-next-line @typescript-eslint/naming-convention
			{TIMEBOX_LLAMA_DIR: '/opt/llama'},
			'/home/alice',
			'linux',
		),
		'/opt/llama/llama',
	);
});

void test('createLlamaCppModel configures ChatOpenAI for local Chat Completions endpoint', () => {
	const model = createLlamaCppModel({
		baseUrl: 'http://127.0.0.1:9931/v1',
		model: 'gemma-4-e2b',
		apiKey: 'not-needed',
		temperature: 0,
	});
	assert.equal(model.model, 'gemma-4-e2b');
	assert.equal(model.useResponsesApi, false);
	assert.equal(model.clientConfig.baseURL, 'http://127.0.0.1:9931/v1');
});

void test('createTimeboxAgent executes tool calls through LangChain ReAct loop and emits events', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const events: WorkflowAgentEvent[] = [];
		const snapshot: TimerSnapshot = {
			workflow: '',
			remainingSeconds: 0,
			muted: false,
			running: false,
		};

		const fakeModel = new FakeToolCallingModel({
			toolCalls: [
				[
					{
						name: 'create_workflow',
						args: {name: 'Study Session', durationMinutes: 25, apps: ['notes']},
						id: 'call-create-1',
					},
				],
				[
					{
						name: 'run_workflow',
						args: {name: 'study-session'},
						id: 'call-run-1',
					},
				],
				[],
			],
		});

		const agent = createTimeboxAgent({
			model: fakeModel,
			host: {
				store,
				async startWorkflow(name) {
					const found = await store.read(name);
					if (!found.ok) {
						return found;
					}

					snapshot.workflow = found.value.name;
					snapshot.remainingSeconds = found.value.duration_minutes * 60;
					snapshot.running = true;
					return success(found.value);
				},
				setAlertsEnabled: enabled => ({...snapshot, muted: !enabled}),
				stopWorkflow: () => failure('No workflow is running.'),
				getTimerSnapshot: () => ({...snapshot}),
				onEvent(event) {
					events.push(event);
				},
			},
		});

		const emptyResult = await agent.send(' '.repeat(3));
		assert.equal(emptyResult.ok, false);

		const response = await agent.send(
			'Create a 25 minute Study Session with notes and start it.',
		);
		assert.equal(response.ok, true);
		assert.equal(
			expectValue(await store.read('study-session')).duration_minutes,
			25,
		);
		assert.equal(snapshot.running, true);
		assert.equal(snapshot.workflow, 'study-session');
		assert.deepEqual(
			events.map(event => event.type),
			['created', 'started'],
		);
	});
});
