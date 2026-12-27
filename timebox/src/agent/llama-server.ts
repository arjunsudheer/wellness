import {spawn, type ChildProcess} from 'node:child_process';
import {constants} from 'node:fs';
import {access, readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {setTimeout as sleep} from 'node:timers/promises';
import {ChatOpenAI} from '@langchain/openai';
import {
	createNoopLogger,
	type Result,
	type TimeboxLogger,
} from '../core/index.js';
import {
	DEFAULT_GEMMA_HF_REPO,
	DEFAULT_LLAMA_DIR_PARTS,
	resolveLlamaServerConfig,
	trimTrailingSeparators,
	type LlamaServerConfig,
} from './model.js';

const DEFAULT_SERVE_HOST = '0.0.0.0';
const DEFAULT_SERVE_PORT = '9931';
const DEFAULT_STARTUP_TIMEOUT_MS = 120_000;
const DEFAULT_POLL_INTERVAL_MS = 500;
const HEALTH_CHECK_TIMEOUT_MS = 1500;

export type LlamaServerOptions = {
	baseUrl?: string;
	model?: string;
	binaryPath?: string;
	cacheDir?: string;
	hfRepo?: string;
	host?: string;
	startupTimeoutMs?: number;
	pollIntervalMs?: number;
	logger?: TimeboxLogger;
	fetchImpl?: typeof fetch;
	spawnImpl?: typeof spawn;
	accessImpl?: (filePath: string, mode?: number) => Promise<void>;
	readdirImpl?: (directoryPath: string) => Promise<string[]>;
};

export type LlamaServer = {
	/**
	Validates server and model exist, spawning local `llama serve` if needed.
	*/
	ensureReady: () => Promise<Result<void>>;
	/**
	Stops the managed `llama serve` process if this instance started it.
	*/
	stop: () => void;
};

/**
 Resolves the `llama` CLI binary path from `TIMEBOX_LLAMA_DIR` or `$HOME/llama.cpp/build/bin`.
 @param environment Environment mapping to read `TIMEBOX_LLAMA_DIR` from.
 @param home Home directory override for tests.
 @param platform Platform override controlling `.exe` suffix on Windows.
 @returns Full path to the `llama` executable.
 */
export function resolveLlamaBinaryPath(
	environment: NodeJS.ProcessEnv = process.env,
	home: string = os.homedir(),
	platform: NodeJS.Platform = process.platform,
): string {
	const customDirectory = environment['TIMEBOX_LLAMA_DIR']?.trim() ?? '';
	const installDirectory =
		customDirectory.length > 0
			? trimTrailingSeparators(customDirectory, ['/', '\\'])
			: path.join(home, ...DEFAULT_LLAMA_DIR_PARTS);
	const executable = platform === 'win32' ? 'llama.exe' : 'llama';
	return path.join(installDirectory, executable);
}

/**
 Resolves the local `llama.cpp` model cache directory.
 @param environment Environment mapping to read `LLAMA_CACHE` from.
 @param home Home directory override for tests.
 @returns Path to the cache directory where downloaded GGUF models are stored.
 */
export function resolveLlamaCacheDirectory(
	environment: NodeJS.ProcessEnv = process.env,
	home: string = os.homedir(),
): string {
	const customCache = environment['LLAMA_CACHE']?.trim() ?? '';
	return customCache.length > 0
		? trimTrailingSeparators(customCache, ['/', '\\'])
		: path.join(home, '.cache', 'llama.cpp');
}

/**
 Creates a LangChain `ChatOpenAI` model backed by a local `llama.cpp` `llama serve` endpoint.
 @param overrides Optional partial overrides merged over environment-resolved defaults.
 @returns Configured `ChatOpenAI` instance ready for `createAgent`.
 */
export function createLlamaCppModel(
	overrides: Partial<LlamaServerConfig> = {},
): ChatOpenAI {
	const resolved = {
		...resolveLlamaServerConfig(),
		...overrides,
	};

	return new ChatOpenAI({
		model: resolved.model,
		temperature: resolved.temperature,
		apiKey: resolved.apiKey,
		useResponsesApi: false,
		maxRetries: 1,
		configuration: {
			// eslint-disable-next-line @typescript-eslint/naming-convention
			baseURL: resolved.baseUrl,
		},
	});
}

/**
 Checks whether a URL targets the local loopback interface.
 @param rawUrl URL string to inspect.
 @returns `true` when the hostname is `127.0.0.1`, `localhost`, `::1`, or `[::1]`.
 */
export function isLoopbackUrl(rawUrl: string): boolean {
	try {
		const {hostname} = new URL(rawUrl);
		return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(hostname);
	} catch {
		return false;
	}
}

/**
 Builds the `llama serve` argument list. Binds to `0.0.0.0` so Docker can reach `host.docker.internal`.
 @param options Optional base URL, Hugging Face repo, and bind host overrides.
 @param options.baseUrl Endpoint URL whose port is passed to `--port`.
 @param options.hfRepo Hugging Face repository identifier for `-hf`.
 @param options.host Bind address passed to `--host`.
 @returns Argument array to pass to the `llama` executable.
 */
// eslint-disable-next-line unicorn/name-replacements
export function buildLlamaServeArgs(
	options: {
		baseUrl?: string;
		hfRepo?: string;
		host?: string;
	} = {},
): string[] {
	const baseUrl = options.baseUrl ?? resolveLlamaServerConfig().baseUrl;
	let port = DEFAULT_SERVE_PORT;
	try {
		const parsed = new URL(baseUrl);
		if (parsed.port.length > 0) {
			port = parsed.port;
		}
	} catch {
		// Fall back to default port when URL is malformed.
	}

	return [
		'serve',
		'-hf',
		options.hfRepo ?? DEFAULT_GEMMA_HF_REPO,
		'--jinja',
		'--host',
		options.host ?? DEFAULT_SERVE_HOST,
		'--port',
		port,
	];
}

/**
Probes `llama serve`'s `/health` endpoint without throwing on connection errors.
*/
async function isServerHealthy(
	baseUrl: string,
	fetchImpl: typeof fetch,
): Promise<boolean> {
	try {
		const {origin} = new URL(baseUrl);
		const health = await fetchImpl(`${origin}/health`, {
			signal: AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS),
		});
		return health.ok;
	} catch {
		return false;
	}
}

/**
 Checks that the `llama.cpp` server exists (executable binary for local, or healthy `/health` for remote).
 @param options Optional endpoint, binary path, and injected `fetch`/`access` implementations.
 @returns Success if reachable or installed, or an actionable error message if missing.
 */
export async function checkServerExists(
	options: Pick<
		LlamaServerOptions,
		'baseUrl' | 'binaryPath' | 'fetchImpl' | 'accessImpl'
	> = {},
): Promise<Result<void>> {
	const baseUrl = trimTrailingSeparators(
		options.baseUrl ?? resolveLlamaServerConfig().baseUrl,
	);
	const fetchImpl = options.fetchImpl ?? fetch;

	if (!isLoopbackUrl(baseUrl)) {
		return (await isServerHealthy(baseUrl, fetchImpl))
			? {ok: true, value: undefined}
			: {
					ok: false,
					message: `Could not reach LLM server at ${baseUrl}. Make sure the server is running or check TIMEBOX_LLM_BASE_URL.`,
				};
	}

	if (await isServerHealthy(baseUrl, fetchImpl)) {
		return {ok: true, value: undefined};
	}

	const binaryPath = options.binaryPath ?? resolveLlamaBinaryPath();
	const accessImpl = options.accessImpl ?? access;
	try {
		await accessImpl(binaryPath, constants.X_OK);
		return {ok: true, value: undefined};
	} catch {
		return {
			ok: false,
			message: `llama.cpp server binary not found or not executable at ${binaryPath}. Install llama.cpp, set TIMEBOX_LLAMA_DIR, or rerun ./install.sh.`,
		};
	}
}

/**
 Checks that the configured model exists (via `/v1/models` if server is up, or local `llama.cpp` cache otherwise).
 Never installs or downloads the model.
 @param options Optional endpoint, model name, Hugging Face repo, cache directory, and test doubles.
 @returns Success if the model is available, or an actionable error message if missing.
 */
export async function checkModelExists(
	options: Pick<
		LlamaServerOptions,
		'baseUrl' | 'model' | 'hfRepo' | 'cacheDir' | 'fetchImpl' | 'readdirImpl'
	> = {},
): Promise<Result<void>> {
	const defaults = resolveLlamaServerConfig();
	const baseUrl = trimTrailingSeparators(options.baseUrl ?? defaults.baseUrl);
	const model = options.model ?? defaults.model;
	const hfRepository = options.hfRepo ?? DEFAULT_GEMMA_HF_REPO;
	const fetchImpl = options.fetchImpl ?? fetch;

	if (await isServerHealthy(baseUrl, fetchImpl)) {
		try {
			const response = await fetchImpl(`${baseUrl}/models`, {
				signal: AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS),
			});
			if (!response.ok) {
				return {
					ok: false,
					message: `Could not verify model '${model}' at ${baseUrl}/models (HTTP ${response.status}).`,
				};
			}

			const body = (await response.json()) as {
				data?: Array<{id?: string}>;
			};
			const ids = (body.data ?? [])
				.map(entry => entry.id ?? '')
				.filter(id => id.length > 0);
			const target = model.toLowerCase();
			const hasModel = ids.some(id => {
				const lowered = id.toLowerCase();
				return (
					lowered === target ||
					lowered.includes(target) ||
					hfRepository.toLowerCase().includes(lowered)
				);
			});
			if (!hasModel) {
				return {
					ok: false,
					message: `Model '${model}' was not found on ${baseUrl}. Available models: ${ids.length > 0 ? ids.join(', ') : '(none)'}.`,
				};
			}

			return {ok: true, value: undefined};
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			return {
				ok: false,
				message: `Could not verify model '${model}' at ${baseUrl}: ${detail}`,
			};
		}
	}

	if (!isLoopbackUrl(baseUrl)) {
		return {
			ok: false,
			message: `Could not reach LLM server at ${baseUrl} to verify model '${model}'.`,
		};
	}

	const cacheDirectory = options.cacheDir ?? resolveLlamaCacheDirectory();
	const readdirImpl = options.readdirImpl ?? readdir;
	let entries: string[];
	try {
		entries = await readdirImpl(cacheDirectory);
	} catch {
		return {
			ok: false,
			message: `Model '${model}' (${hfRepository}) was not found in ${cacheDirectory}. Download the model or rerun ./install.sh.`,
		};
	}

	const needle = model.toLowerCase();
	const repositorySlug = (hfRepository.split(':', 1)[0] ?? '')
		.split('/')
		.at(-1)
		?.toLowerCase();
	const isFound = entries.some(entry => {
		const lowered = entry.toLowerCase();
		return (
			lowered.endsWith('.gguf') &&
			(lowered.includes(needle) ||
				(repositorySlug !== undefined &&
					repositorySlug !== '' &&
					lowered.includes(repositorySlug)))
		);
	});

	return isFound
		? {ok: true, value: undefined}
		: {
				ok: false,
				message: `Model '${model}' (${hfRepository}) was not found in ${cacheDirectory}. Download the model or rerun ./install.sh.`,
			};
}

/**
 Creates an internal `llama.cpp` server manager that validates server & model existence
 and automatically spawns local `llama serve` when not already running.
 @param options Optional server configuration and test doubles.
 @returns Handle with `ensureReady()` and `stop()` methods.
 */
export function createLlamaServer(
	options: LlamaServerOptions = {},
): LlamaServer {
	const defaults = resolveLlamaServerConfig();
	const baseUrl = trimTrailingSeparators(options.baseUrl ?? defaults.baseUrl);
	const model = options.model ?? defaults.model;
	const binaryPath = options.binaryPath ?? resolveLlamaBinaryPath();
	const hfRepository = options.hfRepo ?? DEFAULT_GEMMA_HF_REPO;
	const host = options.host ?? DEFAULT_SERVE_HOST;
	const startupTimeoutMs =
		options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
	const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
	const fetchImpl = options.fetchImpl ?? fetch;
	const spawnImpl = options.spawnImpl ?? spawn;
	const logger = options.logger ?? createNoopLogger();

	let child: ChildProcess | undefined;

	const stopManagedProcess = () => {
		const current = child;
		child = undefined;
		if (current?.exitCode !== null || current.killed) {
			return;
		}

		logger.info('agent', 'llama.stop', {baseUrl, model});
		current.kill('SIGTERM');
	};

	const onProcessExit = () => {
		stopManagedProcess();
	};

	return {
		async ensureReady(): Promise<Result<void>> {
			const serverCheck = await checkServerExists({
				...options,
				baseUrl,
				binaryPath,
				fetchImpl,
			});
			if (!serverCheck.ok) {
				logger.error('agent', 'llama.server_check.failed', {
					baseUrl,
					model,
					error: serverCheck.message,
				});
				return serverCheck;
			}

			const modelCheck = await checkModelExists({
				...options,
				baseUrl,
				model,
				hfRepo: hfRepository,
				fetchImpl,
			});
			if (!modelCheck.ok) {
				logger.error('agent', 'llama.model_check.failed', {
					baseUrl,
					model,
					error: modelCheck.message,
				});
				return modelCheck;
			}

			if (
				!isLoopbackUrl(baseUrl) ||
				(await isServerHealthy(baseUrl, fetchImpl))
			) {
				logger.info('agent', 'llama.reuse', {baseUrl, model});
				return {ok: true, value: undefined};
			}

			const arguments_ = buildLlamaServeArgs({
				baseUrl,
				hfRepo: hfRepository,
				host,
			});
			const startTime = Date.now();
			logger.info('agent', 'llama.start', {baseUrl, model, binaryPath});
			let spawned: ChildProcess;
			try {
				spawned = spawnImpl(binaryPath, arguments_, {
					stdio: ['ignore', 'ignore', 'ignore'],
				});
			} catch (error) {
				const detail = error instanceof Error ? error.message : String(error);
				const message = `Could not start llama.cpp at ${binaryPath}: ${detail}. Set TIMEBOX_LLAMA_DIR to your llama.cpp bin directory.`;
				logger.error('agent', 'llama.start.failed', {
					baseUrl,
					model,
					error: message,
				});
				return {ok: false, message};
			}

			let spawnError: string | undefined;
			let exitReason: string | undefined;
			child = spawned;
			process.once('exit', onProcessExit);

			spawned.once('error', error => {
				spawnError = `Could not start llama.cpp at ${binaryPath}: ${error.message}.`;
				if (child !== spawned) {
					return;
				}

				child = undefined;
				process.off('exit', onProcessExit);
			});
			spawned.once('exit', (code, exitSignal) => {
				exitReason =
					exitSignal === null
						? `exit code ${String(code ?? 'unknown')}`
						: `signal ${exitSignal}`;
				if (child !== spawned) {
					return;
				}

				child = undefined;
				process.off('exit', onProcessExit);
			});

			const deadline = Date.now() + startupTimeoutMs;
			while (Date.now() < deadline) {
				if (spawnError !== undefined) {
					logger.error('agent', 'llama.start.failed', {
						baseUrl,
						model,
						error: spawnError,
					});
					return {ok: false, message: spawnError};
				}

				if (exitReason !== undefined) {
					const message = `llama.cpp exited unexpectedly (${exitReason}).`;
					logger.error('agent', 'llama.exit.unexpected', {
						baseUrl,
						model,
						error: message,
					});
					return {ok: false, message};
				}

				// eslint-disable-next-line no-await-in-loop -- Health checks must poll sequentially until ready.
				if (await isServerHealthy(baseUrl, fetchImpl)) {
					logger.info('agent', 'llama.ready', {
						baseUrl,
						model,
						durationMs: Date.now() - startTime,
					});
					return {ok: true, value: undefined};
				}

				// eslint-disable-next-line no-await-in-loop -- Delay between sequential health-check polls.
				await sleep(pollIntervalMs);
			}

			if (child === spawned) {
				stopManagedProcess();
				process.off('exit', onProcessExit);
			}

			const message = `Timed out waiting for llama.cpp at ${baseUrl} after ${Math.round(startupTimeoutMs / 1000)}s.`;
			logger.error('agent', 'llama.timeout', {
				baseUrl,
				model,
				durationMs: Date.now() - startTime,
				error: message,
			});
			return {ok: false, message};
		},

		stop(): void {
			process.off('exit', onProcessExit);
			stopManagedProcess();
		},
	};
}
