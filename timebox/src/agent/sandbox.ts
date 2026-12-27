import {spawn, type ChildProcessWithoutNullStreams} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import process from 'node:process';
import readline from 'node:readline';
import type {Writable} from 'node:stream';
import {
	createNoopLogger,
	type LogLevel,
	type Result,
	type TimeboxLogger,
	type WorkflowRunner,
	type WorkflowStore,
} from '../core/index.js';
import type {TimeboxAgent} from './agent.js';
import {
	createLlamaServer,
	isLoopbackUrl,
	type LlamaServer,
} from './llama-server.js';
import {
	resolveLlamaServerConfig,
	trimTrailingSeparators,
	type LlamaServerConfig,
} from './model.js';
import {createWorkflowTools, executeWorkflowTool} from './tools.js';

/**
Default Docker image tag for the sandboxed Timebox agent worker.
*/
export const DEFAULT_AGENT_IMAGE = 'timebox-agent:latest';

const MAX_STDERR_BYTES = 4000;
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;

/**
Messages sent from the trusted host TUI to the sandboxed agent worker over stdin.
*/
export type HostToWorkerMessage =
	| {type: 'chat'; id: string; message: string}
	| {type: 'tool_result'; id: string; ok: boolean; result: string};

/**
Messages sent from the sandboxed agent worker back to the trusted host TUI over stdout.
*/
export type WorkerToHostMessage =
	| {type: 'tool_call'; id: string; name: string; args: Record<string, unknown>}
	| {type: 'response'; id: string; ok: boolean; text: string}
	| {
			type: 'trace';
			traceId: string;
			event: string;
			level?: LogLevel;
			fields?: Record<string, unknown>;
	  };

/**
 Writes one newline-delimited JSON protocol frame to a stream.
 @param stream Target writable stream.
 @param message Host or worker protocol payload to serialize.
 */
export function writeProtocolMessage(
	stream: Writable,
	message: HostToWorkerMessage | WorkerToHostMessage,
): void {
	if (!stream.destroyed && stream.writable) {
		stream.write(`${JSON.stringify(message)}\n`);
	}
}

/**
 Validates and parses one line received from the host process.
 @param line Raw newline-delimited JSON line.
 @returns Parsed host message, or `undefined` if malformed.
 */
export function parseHostMessage(
	line: string,
): HostToWorkerMessage | undefined {
	const parsed = parseRecord(line);
	if (!parsed || typeof parsed['id'] !== 'string') {
		return undefined;
	}

	if (parsed['type'] === 'chat' && typeof parsed['message'] === 'string') {
		return {type: 'chat', id: parsed['id'], message: parsed['message']};
	}

	if (
		parsed['type'] === 'tool_result' &&
		typeof parsed['ok'] === 'boolean' &&
		typeof parsed['result'] === 'string'
	) {
		return {
			type: 'tool_result',
			id: parsed['id'],
			ok: parsed['ok'],
			result: parsed['result'],
		};
	}

	return undefined;
}

/**
 Validates and parses one line received from the sandboxed worker process.
 @param line Raw newline-delimited JSON line.
 @returns Parsed worker message, or `undefined` if malformed.
 */
export function parseWorkerMessage(
	line: string,
): WorkerToHostMessage | undefined {
	const parsed = parseRecord(line);
	if (!parsed) {
		return undefined;
	}

	if (
		parsed['type'] === 'trace' &&
		typeof parsed['traceId'] === 'string' &&
		typeof parsed['event'] === 'string'
	) {
		const {level: rawLevel, fields} = parsed;
		const level =
			rawLevel === 'info' || rawLevel === 'error' ? rawLevel : undefined;
		if (rawLevel !== undefined && level === undefined) {
			return undefined;
		}

		if (fields !== undefined && !isRecord(fields)) {
			return undefined;
		}

		return {
			type: 'trace',
			traceId: parsed['traceId'],
			event: parsed['event'],
			...(level !== undefined && {level}),
			...(fields !== undefined && {fields}),
		};
	}

	if (typeof parsed['id'] !== 'string') {
		return undefined;
	}

	if (
		parsed['type'] === 'tool_call' &&
		typeof parsed['name'] === 'string' &&
		isRecord(parsed['args'])
	) {
		return {
			type: 'tool_call',
			id: parsed['id'],
			name: parsed['name'],
			args: parsed['args'],
		};
	}

	if (
		parsed['type'] === 'response' &&
		typeof parsed['ok'] === 'boolean' &&
		typeof parsed['text'] === 'string'
	) {
		return {
			type: 'response',
			id: parsed['id'],
			ok: parsed['ok'],
			text: parsed['text'],
		};
	}

	return undefined;
}

/**
Parses a JSON object line without throwing on malformed input.
*/
function parseRecord(line: string): Record<string, unknown> | undefined {
	const trimmed = line.trim();
	if (trimmed.length === 0) {
		return undefined;
	}

	try {
		const value: unknown = JSON.parse(trimmed);
		return isRecord(value) ? value : undefined;
	} catch {
		return undefined;
	}
}

/**
Narrows an unknown value to a plain non-array object.
*/
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export type TimeboxAgentSessionOptions = {
	store: WorkflowStore;
	runner: WorkflowRunner;
	logger?: TimeboxLogger;
	image?: string;
	modelConfig?: Partial<LlamaServerConfig>;
	llamaServer?: LlamaServer;
	requestTimeoutMs?: number;
	command?: string;
	args?: string[];
};

/**
 Rewrites loopback LLM URLs to `host.docker.internal` so the container can reach
 a `llama serve` instance running on the host machine.
 @param baseUrl Host LLM API base URL.
 @returns Container-reachable base URL.
 */
export function toContainerBaseUrl(baseUrl: string): string {
	if (!isLoopbackUrl(baseUrl)) {
		return baseUrl;
	}

	try {
		const url = new URL(baseUrl);
		url.hostname = 'host.docker.internal';
		return trimTrailingSeparators(url.href);
	} catch {
		return baseUrl;
	}
}

/**
 Builds hardened `docker run` flags for the sandboxed agent worker.
 No host directories are mounted, all capabilities are dropped, and the root
 filesystem is read-only; all tool execution happens in user space on the host.
 @param options Docker image tag and resolved LLM configuration.
 @param options.image Docker image tag to execute.
 @param options.modelConfig Resolved LLM connection settings forwarded via `-e`.
 @returns Argument list passed to `docker`.
 */
// eslint-disable-next-line unicorn/name-replacements
export function buildDockerRunArgs(options: {
	image: string;
	modelConfig: LlamaServerConfig;
}): string[] {
	const containerBaseUrl = toContainerBaseUrl(options.modelConfig.baseUrl);
	return [
		'run',
		'-i',
		'--rm',
		'--read-only',
		'--tmpfs',
		'/tmp:rw,noexec,nosuid,size=64m',
		'--cap-drop=ALL',
		'--security-opt=no-new-privileges',
		'--pids-limit=64',
		'--memory=512m',
		'--add-host=host.docker.internal:host-gateway',
		'-e',
		`TIMEBOX_LLM_BASE_URL=${containerBaseUrl}`,
		'-e',
		`TIMEBOX_LLM_MODEL=${options.modelConfig.model}`,
		'-e',
		`TIMEBOX_LLM_API_KEY=${options.modelConfig.apiKey}`,
		'-e',
		`TIMEBOX_LLM_TEMPERATURE=${String(options.modelConfig.temperature)}`,
		options.image,
	];
}

/**
 Creates a `TimeboxAgent` session that validates/auto-starts `llama.cpp`, reuses a single
 hardened Docker sandbox container across messages, executes the 6 allowlisted tools on the host,
 and tears down the container and managed server on `dispose()`.
 @param options Workflow store, runner, and optional Docker/model/test overrides.
 @returns Session handle exposing `promptAgent()` and `dispose()`.
 */
export function createTimeboxAgentSession(
	options: TimeboxAgentSessionOptions,
): TimeboxAgent {
	type PendingResponse = {
		resolve: (result: Result<string>) => void;
		timer: ReturnType<typeof setTimeout>;
	};

	const environmentImage = process.env['TIMEBOX_AGENT_IMAGE']?.trim() ?? '';
	const image =
		options.image ??
		(environmentImage.length > 0 ? environmentImage : DEFAULT_AGENT_IMAGE);
	const requestTimeoutMs =
		options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
	const modelConfig: LlamaServerConfig = {
		...resolveLlamaServerConfig(),
		...options.modelConfig,
	};
	const logger = options.logger ?? createNoopLogger();
	const llamaServer =
		options.llamaServer ??
		createLlamaServer({
			baseUrl: modelConfig.baseUrl,
			model: modelConfig.model,
			logger,
		});
	const tools = createWorkflowTools({
		store: options.store,
		runner: options.runner,
	});

	let child: ChildProcessWithoutNullStreams | undefined;
	let stdoutReader: readline.Interface | undefined;
	let stderrBuffer = '';
	let isBusy = false;
	const pending = new Map<string, PendingResponse>();

	const rejectAllPending = (message: string) => {
		for (const entry of pending.values()) {
			clearTimeout(entry.timer);
			entry.resolve({ok: false, message});
		}

		pending.clear();
	};

	const cleanupProcess = () => {
		stdoutReader?.close();
		stdoutReader = undefined;
		child = undefined;
	};

	const formatSandboxFailure = (reason: string): string => {
		const detail = stderrBuffer.trim();
		const suffix = detail.length > 0 ? ` (${detail})` : '';
		return `${reason}${suffix}`;
	};

	const stopContainer = () => {
		const current = child;
		rejectAllPending('Sandboxed agent was closed.');
		cleanupProcess();
		const isRunning = current?.exitCode === null && !current.killed;
		if (!isRunning) {
			return;
		}

		current.stdin.end();
		current.kill('SIGTERM');
	};

	const onProcessExit = () => {
		stopContainer();
		llamaServer.stop();
	};

	const ensureWorker = (): Result<ChildProcessWithoutNullStreams> => {
		if (child && !child.killed && child.exitCode === null) {
			return {ok: true, value: child};
		}

		stderrBuffer = '';
		const command = options.command ?? 'docker';
		const arguments_ = options.args ?? buildDockerRunArgs({image, modelConfig});

		let spawned: ChildProcessWithoutNullStreams;
		try {
			spawned = spawn(command, arguments_, {stdio: ['pipe', 'pipe', 'pipe']});
			logger.info('agent', 'sandbox.spawn', {
				command,
				image,
				baseUrl: modelConfig.baseUrl,
				model: modelConfig.model,
			});
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			const message = `Could not start sandboxed agent (${command}): ${detail}`;
			logger.error('agent', 'sandbox.spawn.failed', {
				command,
				image,
				error: detail,
			});
			return {ok: false, message};
		}

		child = spawned;
		process.once('exit', onProcessExit);
		stdoutReader = readline.createInterface({
			input: spawned.stdout,
			crlfDelay: Infinity,
		});

		spawned.stdin.on('error', () => {
			// Ignore broken-pipe errors while shutting down the worker.
		});
		const decoder = new TextDecoder();
		spawned.stderr.on('data', (chunk: Uint8Array) => {
			stderrBuffer = (
				stderrBuffer + decoder.decode(chunk, {stream: true})
			).slice(-MAX_STDERR_BYTES);
		});

		stdoutReader.on('line', line => {
			const message = parseWorkerMessage(line);
			if (!message) {
				return;
			}

			if (message.type === 'trace') {
				logger.trace({
					traceId: message.traceId,
					event: message.event,
					...(message.level !== undefined && {level: message.level}),
					...(message.fields !== undefined && {fields: message.fields}),
				});
				if (message.level === 'error') {
					logger.error('agent', message.event, {
						traceId: message.traceId,
						...message.fields,
					});
				}

				return;
			}

			if (message.type === 'tool_call') {
				const toolStart = Date.now();
				void executeWorkflowTool(tools, message.name, message.args).then(
					result => {
						const durationMs = Date.now() - toolStart;
						if (result.ok) {
							logger.info('agent', 'sandbox.tool_call', {
								id: message.id,
								tool: message.name,
								durationMs,
							});
						} else {
							logger.error('agent', 'sandbox.tool_call.failed', {
								id: message.id,
								tool: message.name,
								durationMs,
								error: result.message,
							});
						}

						if (child === spawned) {
							writeProtocolMessage(spawned.stdin, {
								type: 'tool_result',
								id: message.id,
								ok: result.ok,
								result: result.ok ? result.value : result.message,
							});
						}
					},
				);
				return;
			}

			const entry = pending.get(message.id);
			if (!entry) {
				return;
			}

			pending.delete(message.id);
			clearTimeout(entry.timer);
			entry.resolve(
				message.ok
					? {ok: true, value: message.text}
					: {ok: false, message: message.text},
			);
		});

		spawned.once('error', error => {
			const isDocker = command === 'docker';
			const hint = isDocker
				? `Could not start Docker sandbox (image: ${image}). Ensure Docker is installed and running, and build the image with: docker build -f Dockerfile.agent -t ${image} .`
				: `Could not start sandbox worker (${command}): ${error.message}`;
			logger.error('agent', 'sandbox.error', {
				command,
				image,
				error: error.message,
			});
			cleanupProcess();
			process.off('exit', onProcessExit);
			rejectAllPending(hint);
		});

		spawned.once('exit', (code, signal) => {
			const why =
				signal === null
					? `exit code ${String(code ?? 'unknown')}`
					: `signal ${signal}`;
			cleanupProcess();
			process.off('exit', onProcessExit);
			if (pending.size > 0) {
				const reason = formatSandboxFailure(
					`Sandboxed agent exited unexpectedly (${why}).` +
						(command === 'docker'
							? ` Make sure image '${image}' is built.`
							: ''),
				);
				logger.error('agent', 'sandbox.exit.unexpected', {
					command,
					code,
					signal,
					error: reason,
				});
				rejectAllPending(reason);
			} else {
				const stderr = stderrBuffer.trim();
				logger.info('agent', 'sandbox.exit', {
					command,
					code,
					signal,
					...(stderr.length > 0 && {stderr}),
				});
			}
		});

		return {ok: true, value: spawned};
	};

	return {
		async promptAgent(message: string): Promise<Result<string>> {
			const trimmed = message.trim();
			if (trimmed.length === 0) {
				return {ok: false, message: 'Message cannot be empty.'};
			}

			if (isBusy) {
				return {
					ok: false,
					message: 'Still waiting on the agent response.',
				};
			}

			isBusy = true;
			try {
				const ready = await llamaServer.ensureReady();
				if (!ready.ok) {
					return ready;
				}

				const worker = ensureWorker();
				if (!worker.ok) {
					return worker;
				}

				const id = randomUUID();
				return await new Promise<Result<string>>(resolve => {
					const timer = setTimeout(() => {
						const entry = pending.get(id);
						if (!entry) {
							return;
						}

						pending.delete(id);
						logger.error('agent', 'sandbox.timeout', {
							id,
							timeoutMs: requestTimeoutMs,
						});
						resolve({
							ok: false,
							message: `Sandboxed agent timed out after ${Math.round(requestTimeoutMs / 1000)}s.`,
						});
					}, requestTimeoutMs);
					timer.unref();
					pending.set(id, {resolve, timer});
					writeProtocolMessage(worker.value.stdin, {
						type: 'chat',
						id,
						message: trimmed,
					});
				});
			} finally {
				isBusy = false;
			}
		},

		dispose(): void {
			logger.info('agent', 'sandbox.dispose');
			process.off('exit', onProcessExit);
			stopContainer();
			llamaServer.stop();
		},
	};
}
