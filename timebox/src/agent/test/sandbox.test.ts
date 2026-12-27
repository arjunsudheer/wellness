import assert from 'node:assert/strict';
import process from 'node:process';
import test from 'node:test';
import {failure, success} from '../../core/result.js';
import type {TimerSnapshot} from '../../core/index.js';
import {WorkflowStore} from '../../core/workflow-store.js';
// eslint-disable-next-line node-test/no-import-test-files
import {expectValue, withTemporaryDirectory} from '../../core/test/helpers.js';
import {parseHostMessage, parseWorkerMessage} from '../sandbox-protocol.js';
import {
	buildDockerRunArgs as buildDockerRunArguments,
	createSandboxedTimeboxAgent,
	toContainerBaseUrl,
} from '../sandbox-client.js';
import {
	createRemoteWorkflowTools,
	createWorkflowTools,
	executeWorkflowTool,
} from '../tools.js';

void test('toContainerBaseUrl rewrites loopback addresses for Docker containers', () => {
	assert.equal(
		toContainerBaseUrl('http://127.0.0.1:9931/v1'),
		'http://host.docker.internal:9931/v1',
	);
	assert.equal(
		toContainerBaseUrl('http://localhost:9931/v1/'),
		'http://host.docker.internal:9931/v1',
	);
	assert.equal(
		toContainerBaseUrl('http://[::1]:9931/v1'),
		'http://host.docker.internal:9931/v1',
	);
	assert.equal(
		toContainerBaseUrl('http://192.168.1.10:9931/v1'),
		'http://192.168.1.10:9931/v1',
	);
});

void test('buildDockerRunArgs hardens container without mounting host files', () => {
	const arguments_ = buildDockerRunArguments({
		image: 'timebox-agent:latest',
		modelConfig: {
			baseUrl: 'http://127.0.0.1:9931/v1',
			model: 'gemma-4-e2b',
			apiKey: 'not-needed',
			temperature: 0,
		},
	});

	assert.ok(arguments_.includes('--read-only'));
	assert.ok(arguments_.includes('--cap-drop=ALL'));
	assert.ok(arguments_.includes('--security-opt=no-new-privileges'));
	assert.ok(arguments_.includes('--rm'));
	assert.ok(
		arguments_.includes('--add-host=host.docker.internal:host-gateway'),
	);
	assert.ok(
		arguments_.includes(
			'TIMEBOX_LLM_BASE_URL=http://host.docker.internal:9931/v1',
		),
	);
	assert.ok(!arguments_.includes('-v'));
	assert.ok(!arguments_.includes('--volume'));
	assert.ok(!arguments_.includes('--mount'));
	assert.equal(arguments_.at(-1), 'timebox-agent:latest');
});

void test('protocol parsers accept valid NDJSON messages and reject malformed ones', () => {
	assert.deepEqual(
		parseHostMessage('{"type":"chat","id":"1","message":"hi"}'),
		{type: 'chat', id: '1', message: 'hi'},
	);
	assert.deepEqual(
		parseHostMessage('{"type":"tool_result","id":"2","ok":true,"result":"ok"}'),
		{type: 'tool_result', id: '2', ok: true, result: 'ok'},
	);
	assert.equal(parseHostMessage('not json'), undefined);
	assert.equal(parseHostMessage('{"type":"chat","id":"1"}'), undefined);

	assert.deepEqual(
		parseWorkerMessage(
			'{"type":"tool_call","id":"3","name":"show_workflow","args":{}}',
		),
		{type: 'tool_call', id: '3', name: 'show_workflow', args: {}},
	);
	assert.equal(
		parseWorkerMessage(
			'{"type":"tool_call","id":"3","name":"show_workflow","args":[]}',
		),
		undefined,
	);
});

void test('executeWorkflowTool enforces the allowlist and Zod schema validation', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const tools = createWorkflowTools({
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
		});
		const unknown = await executeWorkflowTool(tools, 'exec_shell', {
			command: 'id',
		});
		assert.equal(unknown.ok, false);
		assert.match(
			unknown.ok ? '' : unknown.message,
			/unknown or disallowed tool/iv,
		);

		const invalidArguments = await executeWorkflowTool(
			tools,
			'create_workflow',
			{name: 'Bad', durationMinutes: -5},
		);
		assert.equal(invalidArguments.ok, false);
		assert.match(
			invalidArguments.ok ? '' : invalidArguments.message,
			/invalid arguments for create_workflow/iv,
		);
	});
});

void test('createRemoteWorkflowTools mirrors all host tool names and forwards calls', async () => {
	const forwarded: Array<[string, Record<string, unknown>]> = [];
	const remoteTools = createRemoteWorkflowTools(async (name, arguments_) => {
		forwarded.push([name, arguments_]);
		return JSON.stringify({ok: true});
	});
	assert.equal(remoteTools.length, 8);
	const creationTool = remoteTools.find(
		item => item.name === 'create_workflow',
	);
	assert.ok(creationTool);
	await creationTool.invoke({name: 'Focus', durationMinutes: 20});
	assert.deepEqual(forwarded, [
		['create_workflow', {name: 'Focus', durationMinutes: 20}],
	]);
});

void test('sandbox client runs tool calls in user space over stdio RPC', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const snapshot: TimerSnapshot = {
			workflow: '',
			remainingSeconds: 0,
			alertsEnabled: true,
			running: false,
		};

		const mockWorker = `
const readline = require('node:readline');
const rl = readline.createInterface({input: process.stdin});
let chatId;
rl.on('line', line => {
	const msg = JSON.parse(line);
	if (msg.type === 'chat') {
		chatId = msg.id;
		process.stdout.write(JSON.stringify({
			type: 'tool_call',
			id: 'tc-1',
			name: 'create_workflow',
			args: {name: 'Sandboxed Flow', durationMinutes: 15},
		}) + '\\n');
	} else if (msg.type === 'tool_result' && msg.id === 'tc-1') {
		process.stdout.write(JSON.stringify({
			type: 'tool_call',
			id: 'tc-2',
			name: 'exec_arbitrary_command',
			args: {cmd: 'rm -rf /'},
		}) + '\\n');
	} else if (msg.type === 'tool_result' && msg.id === 'tc-2') {
		process.stdout.write(JSON.stringify({
			type: 'response',
			id: chatId,
			ok: true,
			text: msg.ok ? 'unexpected' : 'blocked:' + msg.result,
		}) + '\\n');
	}
});
`;

		const agent = createSandboxedTimeboxAgent({
			command: process.execPath,
			args: ['-e', mockWorker],
			host: {
				store,
				async startWorkflow(name) {
					const found = await store.read(name);
					return found.ok ? success(found.value) : found;
				},
				setAlertsEnabled: enabled => ({...snapshot, alertsEnabled: enabled}),
				stopWorkflow: () => failure('No workflow is running.'),
				getTimerSnapshot: () => ({...snapshot}),
			},
		});

		try {
			const reply = await agent.send('create sandboxed flow');
			assert.equal(reply.ok, true);
			assert.match(
				reply.ok ? reply.value : '',
				/blocked:unknown or disallowed tool/iv,
			);

			assert.equal(
				expectValue(await store.read('sandboxed-flow')).duration_minutes,
				15,
			);
		} finally {
			agent.dispose?.();
		}
	});
});

void test('sandbox client reports unexpected worker exits with stderr details', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const agent = createSandboxedTimeboxAgent({
			command: process.execPath,
			args: ['-e', "process.stderr.write('boom details'); process.exit(2);"],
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

		const result = await agent.send('hello');
		assert.equal(result.ok, false);
		assert.match(result.ok ? '' : result.message, /exited unexpectedly/iv);
		assert.match(result.ok ? '' : result.message, /boom details/v);

		agent.dispose?.();
	});
});

void test('sandbox client times out unresponsive worker requests and disposes cleanly before spawn', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const agent = createSandboxedTimeboxAgent({
			command: process.execPath,
			args: ['-e', 'setInterval(() => {}, 1000);'],
			requestTimeoutMs: 50,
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

		// Disposing before any message is sent should be a safe no-op.
		agent.dispose?.();

		const result = await agent.send('hang forever');
		assert.equal(result.ok, false);
		assert.match(result.ok ? '' : result.message, /timed out/iv);

		agent.dispose?.();
	});
});
