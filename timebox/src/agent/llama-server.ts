import {spawn, type ChildProcess} from 'node:child_process';
import {failure, success, type Result} from '../core/result.js';
import {
	DEFAULT_GEMMA_HF_REPO,
	resolveLlamaBinaryPath,
	resolveLlamaServerConfig,
} from './model.js';

const DEFAULT_SERVE_HOST = '0.0.0.0';
const DEFAULT_SERVE_PORT = '9931';
const DEFAULT_STARTUP_TIMEOUT_MS = 600_000;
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
	/** Ensures `llama serve` is reachable, launching it locally when needed. */
	ensureReady: () => Promise<Result<void>>;
	/** Stops the managed `llama serve` process if this manager started it. */
	stop: () => void;
};

/** Checks whether a URL targets the local loopback interface. */
export function isLoopbackUrl(rawUrl: string): boolean {
	try {
		const {hostname} = new URL(rawUrl);
		return (
			hostname === '127.0.0.1'
			|| hostname === 'localhost'
			|| hostname === '::1'
			|| hostname === '[::1]'
		);
	} catch {
		return false;
	}
}

/**
 * Builds the `llama serve` argument list for Gemma 4 E2B.
 * Binds to `0.0.0.0` by default so the Docker-sandboxed agent can reach it via `host.docker.internal`.
 */
export function buildLlamaServeArgs(options: {
	baseUrl?: string;
	hfRepo?: string;
	host?: string;
} = {}): string[] {
	const baseUrl = options.baseUrl ?? resolveLlamaServerConfig().baseUrl;
	let port = DEFAULT_SERVE_PORT;
	try {
		const parsed = new URL(baseUrl);
		if (parsed.port) port = parsed.port;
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

/** Probes `/health` (falling back to `/v1/models` on 404) without throwing on connection errors. */
async function isServerHealthy(baseUrl: string, fetchImpl: typeof fetch): Promise<boolean> {
	try {
		const origin = new URL(baseUrl).origin;
		const health = await fetchImpl(`${origin}/health`, {
			signal: AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS),
		});
		if (health.ok) return true;
		if (health.status !== 404) return false;
	} catch {
		return false;
	}

	try {
		const models = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/models`, {
			signal: AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS),
		});
		return models.ok;
	} catch {
		return false;
	}
}

/**
 * Creates a lifecycle manager that automatically launches and monitors a local
 * `llama serve` process when `TIMEBOX_LLM_BASE_URL` points to localhost.
 * Reuses an already-running server (without killing it on exit) and skips spawning
 * entirely for remote LLM endpoints.
 */
export function createLlamaServeManager(options: LlamaServeOptions = {}): LlamaServeManager {
	const baseUrl = (options.baseUrl ?? resolveLlamaServerConfig().baseUrl).replace(/\/+$/, '');
	const binaryPath = options.binaryPath ?? resolveLlamaBinaryPath();
	const hfRepo = options.hfRepo ?? DEFAULT_GEMMA_HF_REPO;
	const host = options.host ?? DEFAULT_SERVE_HOST;
	const startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
	const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
	const fetchImpl = options.fetchImpl ?? fetch;
	const spawnImpl = options.spawnImpl ?? spawn;

	let child: ChildProcess | undefined;
	let outputBuffer = '';
	let spawnError: string | undefined;
	let exitReason: string | undefined;
	let readyPromise: Promise<Result<void>> | undefined;
	let stopped = false;

	const stopManagedProcess = () => {
		const current = child;
		child = undefined;
		if (current && current.exitCode === null && !current.killed) {
			current.kill('SIGTERM');
		}
	};

	const onProcessExit = () => {
		stopManagedProcess();
	};

	const appendOutput = (chunk: Buffer) => {
		outputBuffer = (outputBuffer + chunk.toString('utf8')).slice(-MAX_OUTPUT_BYTES);
	};

	const formatDetail = () => {
		const trimmed = outputBuffer.trim();
		return trimmed ? ` (${trimmed})` : '';
	};

	const startAndWait = async (): Promise<Result<void>> => {
		if (stopped) return failure('llama.cpp server manager has been stopped.');
		if (!isLoopbackUrl(baseUrl)) return success(undefined);
		if (await isServerHealthy(baseUrl, fetchImpl)) return success(undefined);

		outputBuffer = '';
		spawnError = undefined;
		exitReason = undefined;

		const args = buildLlamaServeArgs({baseUrl, hfRepo, host});
		let spawned: ChildProcess;
		try {
			spawned = spawnImpl(binaryPath, args, {stdio: ['ignore', 'pipe', 'pipe']});
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			return failure(`Could not start llama.cpp at ${binaryPath}: ${detail}. Set TIMEBOX_LLAMA_DIR to your llama.cpp bin directory.`);
		}

		child = spawned;
		process.once('exit', onProcessExit);

		spawned.stdout?.on('data', appendOutput);
		spawned.stderr?.on('data', appendOutput);

		spawned.once('error', error => {
			spawnError = `Could not start llama.cpp at ${binaryPath}: ${error.message}. Set TIMEBOX_LLAMA_DIR to your llama.cpp bin directory.`;
			if (child === spawned) {
				child = undefined;
				process.off('exit', onProcessExit);
			}
		});

		spawned.once('exit', (code, signal) => {
			exitReason = signal ? `signal ${signal}` : `exit code ${String(code ?? 'unknown')}`;
			if (child === spawned) {
				child = undefined;
				process.off('exit', onProcessExit);
			}
		});

		const deadline = Date.now() + startupTimeoutMs;
		while (!stopped && Date.now() < deadline) {
			if (spawnError) return failure(spawnError);
			if (exitReason) {
				return failure(`llama.cpp exited unexpectedly (${exitReason})${formatDetail()}.`);
			}
			if (await isServerHealthy(baseUrl, fetchImpl)) return success(undefined);
			await sleep(pollIntervalMs);
		}

		if (stopped) return failure('llama.cpp startup was cancelled.');
		stopManagedProcess();
		process.off('exit', onProcessExit);
		return failure(`Timed out waiting for llama.cpp at ${baseUrl} after ${Math.round(startupTimeoutMs / 1000)}s${formatDetail()}.`);
	};

	return {
		async ensureReady(): Promise<Result<void>> {
			if (readyPromise) {
				const previous = await readyPromise;
				if (!previous.ok) {
					readyPromise = undefined;
					return previous;
				}
				if (!isLoopbackUrl(baseUrl) || await isServerHealthy(baseUrl, fetchImpl)) {
					return success(undefined);
				}
				readyPromise = undefined;
			}

			stopped = false;
			readyPromise = startAndWait();
			const result = await readyPromise;
			if (!result.ok) {
				readyPromise = undefined;
			}
			return result;
		},
		stop(): void {
			stopped = true;
			readyPromise = undefined;
			process.off('exit', onProcessExit);
			stopManagedProcess();
		},
	};
}

/** Delays polling between health checks. */
function sleep(milliseconds: number): Promise<void> {
	return new Promise(resolve => {
		setTimeout(resolve, milliseconds);
	});
}
