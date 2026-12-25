import os from 'node:os';
import path from 'node:path';
import {ChatOpenAI} from '@langchain/openai';

/** Default relative path under the user's home folder for a `llama.cpp` source build. */
export const DEFAULT_LLAMA_DIR_PARTS = ['llama.cpp', 'build', 'bin'] as const;

/** Default Hugging Face GGUF repository used for Gemma 4 E2B with `llama serve`. */
export const DEFAULT_GEMMA_HF_REPO = 'unsloth/gemma-4-E2B-it-GGUF:Q4_K_XL';

/** Default base URL for a local `llama serve` OpenAI-compatible API. */
export const DEFAULT_LLM_BASE_URL = 'http://127.0.0.1:9931/v1';

/** Default model name passed to `llama serve` for Gemma 4 E2B. */
export const DEFAULT_LLM_MODEL = 'gemma-4-e2b';

/** Placeholder API key required by the OpenAI client when talking to `llama.cpp`. */
const DEFAULT_LLM_API_KEY = 'not-needed';

export type LlamaServerConfig = {
	baseUrl: string;
	model: string;
	apiKey: string;
	temperature: number;
};

/**
 * Resolves the `llama.cpp` installation directory from `TIMEBOX_LLAMA_DIR` or `$HOME/llama.cpp/build/bin`.
 * @param env Environment mapping to read `TIMEBOX_LLAMA_DIR` from.
 * @param home Home directory override for tests.
 * @returns Normalized installation directory path.
 */
export function resolveLlamaInstallDir(
	env: NodeJS.ProcessEnv = process.env,
	home: string = os.homedir(),
): string {
	const customDir = env['TIMEBOX_LLAMA_DIR']?.trim();
	return customDir ? customDir.replace(/[\\/]+$/, '') : path.join(home, ...DEFAULT_LLAMA_DIR_PARTS);
}

/**
 * Resolves the `llama` CLI binary path inside the configured `llama.cpp` install directory.
 * @param env Environment mapping to read `TIMEBOX_LLAMA_DIR` from.
 * @param home Home directory override for tests.
 * @param platform Platform override controlling `.exe` suffix on Windows.
 * @returns Full path to the `llama` executable.
 */
export function resolveLlamaBinaryPath(
	env: NodeJS.ProcessEnv = process.env,
	home: string = os.homedir(),
	platform: NodeJS.Platform = process.platform,
): string {
	const executable = platform === 'win32' ? 'llama.exe' : 'llama';
	return path.join(resolveLlamaInstallDir(env, home), executable);
}

/**
 * Builds the `llama serve` command string for running Gemma 4 E2B locally for the Docker sandbox.
 * @param options Optional environment, home directory, platform, and model config overrides.
 * @returns Copy-pasteable `llama serve` invocation using the resolved binary and port.
 */
export function formatLlamaServeCommand(options: {
	env?: NodeJS.ProcessEnv;
	home?: string;
	platform?: NodeJS.Platform;
	baseUrl?: string;
} = {}): string {
	const env = options.env ?? process.env;
	const binary = resolveLlamaBinaryPath(env, options.home, options.platform);
	const resolvedBaseUrl = options.baseUrl ?? resolveLlamaServerConfig(env).baseUrl;
	let port = '9931';
	try {
		const parsed = new URL(resolvedBaseUrl);
		if (parsed.port) port = parsed.port;
	} catch {
		// Fall back to the default `llama serve` port when the URL is malformed.
	}

	return `${binary} serve -hf ${DEFAULT_GEMMA_HF_REPO} --jinja --host 0.0.0.0 --port ${port}`;
}

/**
 * Resolves `llama serve` connection configuration from environment variables and defaults.
 * @param env Environment mapping to read `TIMEBOX_LLM_*` overrides from.
 * @returns Normalized connection settings for `ChatOpenAI`.
 */
export function resolveLlamaServerConfig(
	env: NodeJS.ProcessEnv = process.env,
): LlamaServerConfig {
	const rawBaseUrl = env['TIMEBOX_LLM_BASE_URL']?.trim();
	const rawModel = env['TIMEBOX_LLM_MODEL']?.trim();
	const rawApiKey = env['TIMEBOX_LLM_API_KEY']?.trim();
	const rawTemperature = env['TIMEBOX_LLM_TEMPERATURE']?.trim();
	const parsedTemperature = rawTemperature ? Number(rawTemperature) : Number.NaN;

	return {
		baseUrl: rawBaseUrl ? rawBaseUrl.replace(/\/+$/, '') : DEFAULT_LLM_BASE_URL,
		model: rawModel || DEFAULT_LLM_MODEL,
		apiKey: rawApiKey || DEFAULT_LLM_API_KEY,
		temperature: Number.isFinite(parsedTemperature) && parsedTemperature >= 0
			? parsedTemperature
			: 0,
	};
}

/**
 * Creates a LangChain `ChatOpenAI` model backed by a local `llama.cpp` `llama serve` endpoint.
 * Forces the Chat Completions API (`useResponsesApi: false`) so requests target
 * `/v1/chat/completions` instead of OpenAI's Responses API.
 * @param overrides Optional partial overrides merged over environment-resolved defaults.
 * @returns Configured `ChatOpenAI` instance ready for `createAgent`.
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
			baseURL: resolved.baseUrl,
		},
	});
}
