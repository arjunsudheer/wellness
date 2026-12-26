import {spawn, type ChildProcess} from 'node:child_process';
import process from 'node:process';
import {setTimeout as sleep} from 'node:timers/promises';
import {failure, success, type Result} from '../core/result.js';
import {
	DEFAULT_GEMMA_HF_REPO,
	resolveLlamaBinaryPath,
	resolveLlamaServerConfig,
	trimTrailingSeparators,
} from './model.js';

const DEFAULT_SERVE_HOST = '0.0.0.0';
const DEFAULT_SERVE_PORT = '9931';
const DEFAULT_STARTUP_TIMEOUT_MS = 120_000;
const DEFAULT_POLL_INTERVAL_MS = 500;
const HEALTH_CHECK_TIMEOUT_MS = 1500;
const MAX_OUTPUT_BYTES = 4000;

export type LlamaServeOptions = {
	baseUrl?: string;
	binaryPath?: string;
	hfRepo?: string;
	host?: string;
	startupTimeoutMs?: number;
	pollIntervalMs?: number;
	fetchImpl?: typeof fetch;
	spawnImpl?: typeof spawn;
};

export type LlamaServeManager = {
	/**
	Ensures `llama serve` is reachable, launching it locally when needed.
	*/
	ensureReady: () => Promise<Result<void>>;
	/**
	Stops the managed `llama serve` process if this manager started it.
	*/
	stop: () => void;
};

/**
Checks whether a URL targets the local loopback interface.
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
 Builds the `llama serve` argument list for Gemma 4 E2B.
 Binds to `0.0.0.0` by default so the Docker-sandboxed agent can reach it via `host.docker.internal`.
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
		// Fall back to the default `llama serve` port when the URL is malformed.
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
 Creates a lifecycle manager that automatically launches and monitors a local
 `llama serve` process when `TIMEBOX_LLM_BASE_URL` points to localhost.
 Reuses an already-running server (without killing it on exit) and skips spawning
 entirely for remote LLM endpoints.
 */
export function createLlamaServeManager(
	options: LlamaServeOptions = {},
): LlamaServeManager {
	const baseUrl = trimTrailingSeparators(
		options.baseUrl ?? resolveLlamaServerConfig().baseUrl,
	);
	const binaryPath = options.binaryPath ?? resolveLlamaBinaryPath();
	const hfRepository = options.hfRepo ?? DEFAULT_GEMMA_HF_REPO;
	const host = options.host ?? DEFAULT_SERVE_HOST;
	const startupTimeoutMs =
		options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
	const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
	const fetchImpl = options.fetchImpl ?? fetch;
	const spawnImpl = options.spawnImpl ?? spawn;

	let child: ChildProcess | undefined;
	let outputBuffer = '';
	let readyPromise: Promise<Result<void>> | undefined;
	let startupController: AbortController | undefined;

	const stopManagedProcess = () => {
		const current = child;
		child = undefined;
		if (current?.exitCode === null && !current.killed) {
			current.kill('SIGTERM');
		}
	};

	const onProcessExit = () => {
		stopManagedProcess();
	};

	const decoder = new TextDecoder();
	const appendOutput = (chunk: Uint8Array) => {
		outputBuffer = (outputBuffer + decoder.decode(chunk, {stream: true})).slice(
			-MAX_OUTPUT_BYTES,
		);
	};

	const formatDetail = () => {
		const trimmed = outputBuffer.trim();
		return trimmed.length > 0 ? ` (${trimmed})` : '';
	};

	const startAndWait = async (signal: AbortSignal): Promise<Result<void>> => {
		if (signal.aborted) {
			return failure('llama.cpp startup was cancelled.');
		}

		if (
			!isLoopbackUrl(baseUrl) ||
			(await isServerHealthy(baseUrl, fetchImpl))
		) {
			return success(undefined);
		}

		if (signal.aborted) {
			return failure('llama.cpp startup was cancelled.');
		}

		outputBuffer = '';
		const attempt: {spawnError?: string; exitReason?: string} = {};

		const arguments_ = buildLlamaServeArgs({
			baseUrl,
			hfRepo: hfRepository,
			host,
		});
		let spawned: ChildProcess;
		try {
			spawned = spawnImpl(binaryPath, arguments_, {
				stdio: ['ignore', 'pipe', 'pipe'],
			});
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			return failure(
				`Could not start llama.cpp at ${binaryPath}: ${detail}. Set TIMEBOX_LLAMA_DIR to your llama.cpp bin directory.`,
			);
		}

		child = spawned;
		process.once('exit', onProcessExit);

		spawned.stdout?.on('data', appendOutput);
		spawned.stderr?.on('data', appendOutput);

		spawned.once('error', error => {
			attempt.spawnError = `Could not start llama.cpp at ${binaryPath}: ${error.message}. Set TIMEBOX_LLAMA_DIR to your llama.cpp bin directory.`;
			if (child !== spawned) {
				return;
			}

			child = undefined;
			process.off('exit', onProcessExit);
		});

		spawned.once('exit', (code, exitSignal) => {
			attempt.exitReason =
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
		while (!signal.aborted && Date.now() < deadline) {
			if (attempt.spawnError !== undefined) {
				return failure(attempt.spawnError);
			}

			if (attempt.exitReason !== undefined) {
				return failure(
					`llama.cpp exited unexpectedly (${attempt.exitReason})${formatDetail()}.`,
				);
			}

			// eslint-disable-next-line no-await-in-loop -- Health checks must poll sequentially until ready.
			if (await isServerHealthy(baseUrl, fetchImpl)) {
				return success(undefined);
			}

			try {
				// eslint-disable-next-line no-await-in-loop -- Delay between sequential health-check polls.
				await sleep(pollIntervalMs, undefined, {signal});
			} catch {
				return failure('llama.cpp startup was cancelled.');
			}
		}

		if (signal.aborted) {
			return failure('llama.cpp startup was cancelled.');
		}

		if (child === spawned) {
			stopManagedProcess();
			process.off('exit', onProcessExit);
		}

		return failure(
			`Timed out waiting for llama.cpp at ${baseUrl} after ${Math.round(startupTimeoutMs / 1000)}s${formatDetail()}.`,
		);
	};

	return {
		async ensureReady(): Promise<Result<void>> {
			if (readyPromise) {
				const previous = await readyPromise;
				if (!previous.ok) {
					readyPromise = undefined;
					return previous;
				}

				if (
					!isLoopbackUrl(baseUrl) ||
					(await isServerHealthy(baseUrl, fetchImpl))
				) {
					return success(undefined);
				}

				readyPromise = undefined;
			}

			const controller = new AbortController();
			startupController = controller;
			const currentPromise = startAndWait(controller.signal);
			readyPromise = currentPromise;
			const result = await currentPromise;
			if (startupController === controller) {
				startupController = undefined;
			}

			if (readyPromise === currentPromise && !result.ok) {
				readyPromise = undefined;
			}

			return result;
		},
		stop(): void {
			startupController?.abort();
			startupController = undefined;
			readyPromise = undefined;
			process.off('exit', onProcessExit);
			stopManagedProcess();
		},
	};
}
