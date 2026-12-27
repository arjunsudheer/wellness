import assert from 'node:assert/strict';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import {
	createTimeboxCore,
	type AgentTraceEvent,
	type TimeboxLogger,
} from '../../core/index.js';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {withTemporaryDirectory} from '../../core/test/helpers.js';
import {
	buildDockerRunArgs as buildDockerRunArguments,
	createTimeboxAgentSession,
	parseHostMessage,
	parseWorkerMessage,
	toContainerBaseUrl,
} from '../sandbox.js';
import {
	createRemoteWorkflowTools,
	createWorkflowTools,
	executeWorkflowTool,
} from '../tools.js';

void test('toContainerBaseUrl and buildDockerRunArgs harden the sandbox without host mounts', () => {
	assert.equal(
		toContainerBaseUrl('http://127.0.0.1:9931/v1'),
		'http://host.docker.internal:9931/v1',
	);
	assert.equal(
		toContainerBaseUrl('https://remote.example.com/v1'),
		'https://remote.example.com/v1',
	);

	const arguments_ = buildDockerRunArguments({
		image: 'timebox-agent:test',
		modelConfig: {
			baseUrl: 'http://127.0.0.1:9931/v1',
			model: 'gemma-4-e2b',
			apiKey: 'not-needed',
			temperature: 0,
		},
	});
	assert.ok(arguments_.includes('--rm'));
	assert.ok(arguments_.includes('--read-only'));
	assert.ok(arguments_.includes('--cap-drop=ALL'));
	assert.ok(arguments_.includes('--security-opt=no-new-privileges'));
	assert.equal(arguments_.includes('-v'), false);
	assert.equal(arguments_.includes('--mount'), false);
});

void test('NDJSON protocol parsers accept valid frames and reject malformed ones', () => {
	assert.deepEqual(
		parseHostMessage('{"type":"chat","id":"1","message":"hi"}'),
		{type: 'chat', id: '1', message: 'hi'},
	);
	assert.equal(parseHostMessage('not json'), undefined);
	assert.deepEqual(
		parseWorkerMessage('{"type":"response","id":"1","ok":true,"text":"hello"}'),
		{type: 'response', id: '1', ok: true, text: 'hello'},
	);
	assert.equal(parseWorkerMessage('{"type":"tool_call","id":"1"}'), undefined);
	assert.deepEqual(
		parseWorkerMessage(
			'{"type":"trace","traceId":"abc123","event":"llm.request","level":"info","fields":{"model":"test"}}',
		),
		{
			type: 'trace',
			traceId: 'abc123',
			event: 'llm.request',
			level: 'info',
			fields: {model: 'test'},
		},
	);
	assert.equal(
		parseWorkerMessage(
			'{"type":"trace","traceId":"abc123","event":"llm.request","level":"warn"}',
		),
		undefined,
	);
});

void test('createRemoteWorkflowTools mirrors the 6 host tool names and executeWorkflowTool enforces allowlist', async () => {
	await withTemporaryDirectory(async directory => {
		const core = createTimeboxCore(directory);
		const hostTools = createWorkflowTools(core);
		const remoteTools = createRemoteWorkflowTools(
			async name => `called:${name}`,
		);
		assert.deepEqual(
			remoteTools.map(item => item.name),
			hostTools.map(item => item.name),
		);

		const unknown = await executeWorkflowTool(hostTools, 'shell_exec', {});
		assert.equal(unknown.ok, false);
		assert.match(unknown.message, /Unknown or disallowed tool/v);

		const badArguments = await executeWorkflowTool(
			hostTools,
			'create_workflow',
			{
				name: 'ok',
				durationMinutes: -5,
			},
		);
		assert.equal(badArguments.ok, false);
		assert.match(badArguments.message, /Invalid arguments/v);
	});
});

void test('createTimeboxAgentSession reuses one worker across messages, executes RPC tools, and disposes cleanly', async () => {
	await withTemporaryDirectory(async directory => {
		const core = createTimeboxCore(directory);
		const fakeWorkerCode = `
			const readline = require('node:readline');
			const rl = readline.createInterface({input: process.stdin});
			let count = 0;
			rl.on('line', line => {
				const msg = JSON.parse(line);
				if (msg.type === 'chat') {
					count += 1;
					if (count === 1) {
						process.stdout.write(JSON.stringify({type: 'trace', traceId: 't-abc', event: 'prompt.start', fields: {promptChars: 15}}) + '\\n');
						process.stdout.write(JSON.stringify({type: 'trace', traceId: 't-abc', event: 'tool.call.error', level: 'error', fields: {tool: 'create_workflow', error: 'test'}}) + '\\n');
						process.stdout.write(JSON.stringify({type: 'tool_call', id: 't1', name: 'create_workflow', args: {name: 'Rpc Test', durationMinutes: 15}}) + '\\n');
						rl.once('line', resLine => {
							const res = JSON.parse(resLine);
							process.stdout.write(JSON.stringify({type: 'response', id: msg.id, ok: res.ok, text: 'pid=' + process.pid + ' ' + res.result}) + '\\n');
						});
					} else {
						process.stdout.write(JSON.stringify({type: 'response', id: msg.id, ok: true, text: 'pid=' + process.pid + ' count=' + count}) + '\\n');
					}
				}
			});
		`;

		const traces: AgentTraceEvent[] = [];
		const errors: string[] = [];
		const infos: string[] = [];
		const logger: TimeboxLogger = {
			info(_source, event) {
				infos.push(event);
			},
			error(_source, event) {
				errors.push(event);
			},
			trace(event) {
				traces.push(event);
			},
		};

		const session = createTimeboxAgentSession({
			store: core.store,
			runner: core.runner,
			logger,
			command: process.execPath,
			args: ['-e', fakeWorkerCode],
			llamaServer: {
				ensureReady: async () => ({ok: true, value: undefined}),
				stop() {
					// No-op in test.
				},
			},
		});

		const first = await session.promptAgent('create rpc test');
		assert.equal(first.ok, true);
		assert.match(first.ok ? first.value : '', /rpc-test/v);

		const second = await session.promptAgent('again');
		assert.equal(second.ok, true);

		const firstPid = /pid=(?<pid>\d+)/v.exec(first.ok ? first.value : '')
			?.groups?.['pid'];
		const secondPid = /pid=(?<pid>\d+)/v.exec(second.ok ? second.value : '')
			?.groups?.['pid'];
		assert.notStrictEqual(firstPid, undefined);
		assert.notEqual(firstPid, undefined);
		assert.ok((firstPid?.length ?? 0) > 0);
		assert.equal(firstPid, secondPid);
		assert.match(second.ok ? second.value : '', /count=2/v);

		session.dispose();
		assert.ok(traces.some(event => event.event === 'prompt.start'));
		assert.ok(
			traces.some(
				event => event.event === 'tool.call.error' && event.level === 'error',
			),
		);
		assert.ok(errors.includes('tool.call.error'));
		assert.ok(infos.includes('sandbox.spawn'));
		assert.ok(infos.includes('sandbox.tool_call'));
		assert.ok(infos.includes('sandbox.dispose'));
		// Ensure the test doesn't leak a path reference warning.
		assert.ok(path.isAbsolute(directory));
	});
});
