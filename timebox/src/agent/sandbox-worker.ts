import {randomUUID} from 'node:crypto';
import process from 'node:process';
import readline from 'node:readline';
import {createTimeboxAgent} from './agent.js';
import {parseHostMessage, writeProtocolMessage} from './sandbox.js';
import {createRemoteWorkflowTools} from './tools.js';

/**
 Runs the sandboxed LangChain ReAct agent loop over stdin/stdout NDJSON RPC.
 All workflow tools are forwarded back to the host process; this worker never
 reads or writes `~/.timebox/workflows` or spawns user-space apps directly.
 */
function runSandboxWorker(): void {
	const pendingToolCalls = new Map<string, (result: string) => void>();

	const callRemoteTool = async (
		name: string,
		arguments_: Record<string, unknown>,
	): Promise<string> =>
		new Promise(resolve => {
			const id = randomUUID();
			pendingToolCalls.set(id, resolve);
			writeProtocolMessage(process.stdout, {
				type: 'tool_call',
				id,
				name,
				args: arguments_,
			});
		});

	const agent = createTimeboxAgent({
		tools: createRemoteWorkflowTools(callRemoteTool),
		onTrace(event) {
			writeProtocolMessage(process.stdout, {
				type: 'trace',
				traceId: event.traceId,
				event: event.event,
				...(event.level !== undefined && {level: event.level}),
				...(event.fields !== undefined && {fields: {...event.fields}}),
			});
		},
	});

	const input = readline.createInterface({
		input: process.stdin,
		crlfDelay: Infinity,
	});

	input.on('line', line => {
		const message = parseHostMessage(line);
		if (!message) {
			return;
		}

		if (message.type === 'tool_result') {
			const resolve = pendingToolCalls.get(message.id);
			if (!resolve) {
				return;
			}

			pendingToolCalls.delete(message.id);
			resolve(message.ok ? message.result : `Tool error: ${message.result}`);
			return;
		}

		void agent.promptAgent(message.message).then(result => {
			writeProtocolMessage(process.stdout, {
				type: 'response',
				id: message.id,
				ok: result.ok,
				text: result.ok ? result.value : result.message,
			});
		});
	});

	input.on('close', () => {
		for (const resolve of pendingToolCalls.values()) {
			resolve('Tool channel closed before the host responded.');
		}

		pendingToolCalls.clear();
	});
}

runSandboxWorker();
