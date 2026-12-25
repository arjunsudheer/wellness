import assert from 'node:assert/strict';
import test from 'node:test';
import {failure, success} from '../../core/result.js';
import type {TimerSnapshot} from '../../core/index.js';
import {WorkflowStore} from '../../core/workflow-store.js';
import {expectValue, withTempDirectory} from '../../core/test/helpers.js';
import {parseHostMessage, parseWorkerMessage} from '../sandbox-protocol.js';
import {buildDockerRunArgs, createSandboxedTimeboxAgent, toContainerBaseUrl} from '../sandbox-client.js';
import {createRemoteWorkflowTools, createWorkflowTools, executeWorkflowTool, type WorkflowAgentEvent} from '../tools.js';

test('toContainerBaseUrl rewrites loopback addresses for Docker containers', () => {
	assert.equal(toContainerBaseUrl('http://127.0.0.1:9931/v1'), 'http://host.docker.internal:9931/v1');
	assert.equal(toContainerBaseUrl('http://localhost:9931/v1/'), 'http://host.docker.internal:9931/v1');
	assert.equal(toContainerBaseUrl('http://[::1]:9931/v1'), 'http://host.docker.internal:9931/v1');
	assert.equal(toContainerBaseUrl('http://192.168.1.10:9931/v1'), 'http://192.168.1.10:9931/v1');
});

test('buildDockerRunArgs hardens container without mounting host files', () => {
	const args = buildDockerRunArgs({
		image: 'timebox-agent:latest',
		modelConfig: {
			baseUrl: 'http://127.0.0.1:9931/v1',
			model: 'gemma-4-e2b',
			apiKey: 'not-needed',
			temperature: 0,
		},
	});

	assert.ok(args.includes('--read-only'));
	assert.ok(args.includes('--cap-drop=ALL'));
	assert.ok(args.includes('--security-opt=no-new-privileges'));
	assert.ok(args.includes('--rm'));
	assert.ok(args.includes('--add-host=host.docker.internal:host-gateway'));
	assert.ok(args.includes('TIMEBOX_LLM_BASE_URL=http://host.docker.internal:9931/v1'));
	assert.ok(!args.includes('-v'));
	assert.ok(!args.includes('--volume'));
	assert.ok(!args.includes('--mount'));
	assert.equal(args.at(-1), 'timebox-agent:latest');
});

test('protocol parsers accept valid NDJSON messages and reject malformed ones', () => {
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
		parseWorkerMessage('{"type":"tool_call","id":"3","name":"list_workflows","args":{}}'),
		{type: 'tool_call', id: '3', name: 'list_workflows', args: {}},
	);
	assert.equal(parseWorkerMessage('{"type":"tool_call","id":"3","name":"list_workflows","args":[]}'), undefined);
});

test('executeWorkflowTool enforces the allowlist and Zod schema validation', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const tools = createWorkflowTools({
			store,
			startWorkflow: async () => failure('unused'),
			addTime: () => failure('unused'),
			muteTimer: () => ({workflow: '', remainingSeconds: 0, muted: true, running: false}),
			unmuteTimer: () => ({workflow: '', remainingSeconds: 0, muted: false, running: false}),
			stopWorkflow: () => failure('unused'),
			getTimerSnapshot: () => ({workflow: '', remainingSeconds: 0, muted: false, running: false}),
		});
		const unknown = await executeWorkflowTool(tools, 'exec_shell', {command: 'id'});
		assert.equal(unknown.ok, false);
		if (!unknown.ok) assert.match(unknown.message, /Unknown or disallowed tool/i);

		const invalidArgs = await executeWorkflowTool(tools, 'create_workflow', {name: 'Bad', durationMinutes: -5});
		assert.equal(invalidArgs.ok, false);
		if (!invalidArgs.ok) assert.match(invalidArgs.message, /Invalid arguments for create_workflow/i);
	});
});

test('createRemoteWorkflowTools mirrors all host tool names and forwards calls', async () => {
	const forwarded: Array<[string, Record<string, unknown>]> = [];
	const remoteTools = createRemoteWorkflowTools(async (name, args) => {
		forwarded.push([name, args]);
		return JSON.stringify({ok: true});
	});
	assert.equal(remoteTools.length, 12);
	const createTool = remoteTools.find(item => item.name === 'create_workflow');
	assert.ok(createTool);
	await createTool.invoke({name: 'Focus', durationMinutes: 20});
	assert.deepEqual(forwarded, [['create_workflow', {name: 'Focus', durationMinutes: 20}]]);
});

test('sandbox client runs tool calls in user space over stdio RPC and emits TUI events', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const events: WorkflowAgentEvent[] = [];
		const snapshot: TimerSnapshot = {workflow: '', remainingSeconds: 0, muted: false, running: false};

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
				startWorkflow: async name => {
					const found = await store.read(name);
					if (!found.ok) return found;
					return success(found.value);
				},
				addTime: () => failure('No workflow timer is running.'),
				muteTimer: () => ({...snapshot}),
				unmuteTimer: () => ({...snapshot}),
				stopWorkflow: () => failure('No workflow is running.'),
				getTimerSnapshot: () => ({...snapshot}),
				onEvent: event => events.push(event),
			},
		});

		try {
			const reply = await agent.send('create sandboxed flow');
			assert.equal(reply.ok, true);
			if (reply.ok) assert.match(reply.value, /blocked:Unknown or disallowed tool/i);
			assert.equal(expectValue(await store.read('sandboxed-flow')).duration_minutes, 15);
			assert.deepEqual(events.map(event => event.type), ['created']);
		} finally {
			agent.dispose?.();
		}
	});
});

test('sandbox client reports unexpected worker exits with stderr details', async () => {
	await withTempDirectory(async directory => {
		const store = new WorkflowStore(directory);
		const agent = createSandboxedTimeboxAgent({
			command: process.execPath,
			args: ['-e', "process.stderr.write('boom details'); process.exit(2);"],
			host: {
				store,
				startWorkflow: async () => failure('unused'),
				addTime: () => failure('unused'),
				muteTimer: () => ({workflow: '', remainingSeconds: 0, muted: false, running: false}),
				unmuteTimer: () => ({workflow: '', remainingSeconds: 0, muted: false, running: false}),
				stopWorkflow: () => failure('unused'),
				getTimerSnapshot: () => ({workflow: '', remainingSeconds: 0, muted: false, running: false}),
			},
		});

		const result = await agent.send('hello');
		assert.equal(result.ok, false);
		if (!result.ok) {
			assert.match(result.message, /exited unexpectedly/i);
			assert.match(result.message, /boom details/);
		}
		agent.dispose?.();
	});
});
