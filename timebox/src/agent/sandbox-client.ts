import {spawn, type ChildProcessWithoutNullStreams} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import process from 'node:process';
import readline from 'node:readline';
import {failure, success, type Result} from '../core/result.js';
import type {TimeboxAgent} from './agent.js';
import {
	resolveLlamaServerConfig,
	trimTrailingSeparators,
	type LlamaServerConfig,
} from './model.js';
import {isLoopbackUrl} from './llama-server.js';
import {parseWorkerMessage, writeProtocolMessage} from './sandbox-protocol.js';
import {
	createWorkflowTools,
	executeWorkflowTool,
	type WorkflowAgentHost,
} from './tools.js';

/**
Default Docker image tag for the sandboxed Timebox agent worker.
*/
export const DEFAULT_AGENT_IMAGE = 'timebox-agent:latest';

const MAX_STDERR_BYTES = 4000;
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;

export type SandboxedAgentOptions = {
	host: WorkflowAgentHost;
	image?: string;
	modelConfig?: Partial<LlamaServerConfig>;
	/**
	Maximum time to wait for a single worker response before failing the request.
	*/
	requestTimeoutMs?: number;
	/**
	Optional executable override (used in tests to run the worker directly with `node`).
	*/
	command?: string;
	/**
	Optional explicit arguments paired with `command`.
	*/
	args?: string[];
};

/**
 Rewrites loopback LLM URLs to `host.docker.internal` so the container can reach
 a `llama serve` instance running on the host machine.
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
 Creates a `TimeboxAgent` that runs the LangChain ReAct loop inside a Docker sandbox
 and executes all allowlisted workflow tools in user space inside the host TUI process.
 Spawns the container lazily on the first message so TUI startup stays instant.
 @param options User-space host callbacks, Docker image override, and model configuration.
 @returns Agent handle implementing `send` and `dispose`.
 */
export function createSandboxedTimeboxAgent(
	options: SandboxedAgentOptions,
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
	const tools = createWorkflowTools(options.host);

	let child: ChildProcessWithoutNullStreams | undefined;
	let stdoutReader: readline.Interface | undefined;
	let stderrBuffer = '';
	const pending = new Map<string, PendingResponse>();

	const rejectAllPending = (message: string) => {
		for (const entry of pending.values()) {
			clearTimeout(entry.timer);
			entry.resolve(failure(message));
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

	const ensureWorker = (): Result<ChildProcessWithoutNullStreams> => {
		if (child && !child.killed && child.exitCode === null) {
			return success(child);
		}

		stderrBuffer = '';
		const command = options.command ?? 'docker';
		const arguments_ = options.args ?? buildDockerRunArgs({image, modelConfig});

		let spawned: ChildProcessWithoutNullStreams;
		try {
			spawned = spawn(command, arguments_, {stdio: ['pipe', 'pipe', 'pipe']});
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			return failure(`Could not start sandboxed agent (${command}): ${detail}`);
		}

		child = spawned;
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

			if (message.type === 'tool_call') {
				void executeWorkflowTool(tools, message.name, message.args).then(
					result => {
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

			entry.resolve(message.ok ? success(message.text) : failure(message.text));
		});

		spawned.once('error', error => {
			const isDocker = command === 'docker';
			const hint = isDocker
				? `Could not start Docker sandbox (image: ${image}). Ensure Docker is installed and running, and build the image with: docker build -f Dockerfile.agent -t ${image} .`
				: `Could not start sandbox worker (${command}): ${error.message}`;
			cleanupProcess();
			rejectAllPending(hint);
		});

		spawned.once('exit', (code, signal) => {
			const why =
				signal === null
					? `exit code ${String(code ?? 'unknown')}`
					: `signal ${signal}`;
			cleanupProcess();
			if (pending.size > 0) {
				rejectAllPending(
					formatSandboxFailure(
						`Sandboxed agent exited unexpectedly (${why}).` +
							(command === 'docker'
								? ` Make sure image '${image}' is built.`
								: ''),
					),
				);
			}
		});

		return success(spawned);
	};

	return {
		async send(message: string): Promise<Result<string>> {
			const trimmed = message.trim();
			if (trimmed.length === 0) {
				return failure('Message cannot be empty.');
			}

			const worker = ensureWorker();
			if (!worker.ok) {
				return worker;
			}

			const id = randomUUID();
			return new Promise<Result<string>>(resolve => {
				const timer = setTimeout(() => {
					const entry = pending.get(id);
					if (!entry) {
						return;
					}

					pending.delete(id);
					entry.resolve(
						failure(
							`Sandboxed agent timed out after ${Math.round(requestTimeoutMs / 1000)}s.`,
						),
					);
				}, requestTimeoutMs);
				timer.unref();
				pending.set(id, {resolve, timer});
				writeProtocolMessage(worker.value.stdin, {
					type: 'chat',
					id,
					message: trimmed,
				});
			});
		},
		dispose(): void {
			const current = child;
			rejectAllPending('Sandboxed agent was closed.');
			cleanupProcess();
			const isRunning = current?.exitCode === null && !current.killed;
			if (!isRunning) {
				return;
			}

			current.stdin.end();
			current.kill('SIGTERM');
		},
	};
}
