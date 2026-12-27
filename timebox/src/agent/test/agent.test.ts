import assert from 'node:assert/strict';
import test from 'node:test';
import {AIMessage, FakeToolCallingModel, type BaseMessage} from 'langchain';
import {BaseChatModel} from '@langchain/core/language_models/chat_models';
import type {ChatResult} from '@langchain/core/outputs';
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

void test('createTimeboxAgent executes tool calls through LangChain ReAct loop', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const snapshot: TimerSnapshot = {
			workflow: '',
			remainingSeconds: 0,
			alertsEnabled: true,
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
				setAlertsEnabled: enabled => ({...snapshot, alertsEnabled: enabled}),
				stopWorkflow: () => failure('No workflow is running.'),
				getTimerSnapshot: () => ({...snapshot}),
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
	});
});

class RecordingChatModel extends BaseChatModel {
	private readonly handler: (messages: BaseMessage[]) => Promise<ChatResult>;
	readonly calls: BaseMessage[][] = [];

	constructor(handler: (messages: BaseMessage[]) => Promise<ChatResult>) {
		super({});
		this.handler = handler;
	}

	// eslint-disable-next-line unicorn/prefer-private-class-fields
	_llmType(): string {
		return 'recording-test';
	}

	override bindTools() {
		return this;
	}

	// eslint-disable-next-line unicorn/prefer-private-class-fields
	async _generate(messages: BaseMessage[]): Promise<ChatResult> {
		this.calls.push([...messages]);
		return this.handler(messages);
	}
}

void test('createTimeboxAgent enforces maxModelCallsPerRun via middleware and avoids llama.cpp errors for custom models', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const baseHost = {
			store,
			startWorkflow: async () => failure('unused'),
			setAlertsEnabled: (isEnabled: boolean) => ({
				workflow: '',
				remainingSeconds: 0,
				alertsEnabled: isEnabled,
				running: false,
			}),
			stopWorkflow: () => failure('unused'),
			getTimerSnapshot: () => ({
				workflow: '',
				remainingSeconds: 0,
				alertsEnabled: true,
				running: false,
			}),
		};

		const loopingModel = new FakeToolCallingModel({
			toolCalls: [
				[{name: 'get_workflow_status', args: {}, id: 'loop-1'}],
				[{name: 'get_workflow_status', args: {}, id: 'loop-2'}],
				[{name: 'get_workflow_status', args: {}, id: 'loop-3'}],
			],
		});
		const limitedAgent = createTimeboxAgent({
			model: loopingModel,
			maxModelCallsPerRun: 2,
			host: baseHost,
		});
		const limitResult = await limitedAgent.send('Loop forever');
		assert.equal(limitResult.ok, false);
		assert.match(
			limitResult.ok ? '' : limitResult.message,
			/too many tool steps/iv,
		);

		const failingCustomModel = new RecordingChatModel(async () => {
			throw new Error('fetch failed');
		});
		const customAgent = createTimeboxAgent({
			model: failingCustomModel,
			host: baseHost,
		});
		const connResult = await customAgent.send('hi');
		assert.equal(connResult.ok, false);
		assert.doesNotMatch(
			connResult.ok ? '' : connResult.message,
			/llama\.cpp/iv,
		);
		assert.match(
			connResult.ok ? '' : connResult.message,
			/configured model endpoint/iv,
		);
	});
});

void test('createTimeboxAgent trims old turns when history exceeds maxHistoryTokens', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const recordingModel = new RecordingChatModel(async () => {
			const message = new AIMessage('A'.repeat(500));
			return {generations: [{text: message.text, message}]};
		});

		const agent = createTimeboxAgent({
			model: recordingModel,
			maxHistoryTokens: 100,
			host: {
				store,
				startWorkflow: async () => failure('unused'),
				setAlertsEnabled: enabled => ({
					workflow: '',
					remainingSeconds: 0,
					alertsEnabled: enabled,
					running: false,
				}),
				stopWorkflow: () => failure('unused'),
				getTimerSnapshot: () => ({
					workflow: '',
					remainingSeconds: 0,
					alertsEnabled: true,
					running: false,
				}),
			},
		});

		const first = await agent.send('first turn prompt');
		assert.equal(first.ok, true);
		const second = await agent.send('second turn prompt');
		assert.equal(second.ok, true);

		const secondCallTexts =
			recordingModel.calls[1]?.map(message => message.text) ?? [];
		assert.equal(secondCallTexts.includes('first turn prompt'), false);
		assert.ok(secondCallTexts.includes('second turn prompt'));
	});
});
