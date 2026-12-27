import process from 'node:process';

/**
Default relative path under the user's home folder for a `llama.cpp` source build.
*/
export const DEFAULT_LLAMA_DIR_PARTS = ['llama.cpp', 'build', 'bin'] as const;

/**
Default Hugging Face GGUF repository used for Gemma 4 E2B with `llama serve`.
*/
export const DEFAULT_GEMMA_HF_REPO = 'unsloth/gemma-4-E2B-it-GGUF:Q4_K_XL';

/**
Default base URL for a local `llama serve` OpenAI-compatible API.
*/
export const DEFAULT_LLM_BASE_URL = 'http://127.0.0.1:9931/v1';

/**
Default model name passed to `llama serve` for Gemma 4 E2B.
*/
export const DEFAULT_LLM_MODEL = 'gemma-4-e2b';

/**
Placeholder API key required by the OpenAI client when talking to `llama.cpp`.
*/
const DEFAULT_LLM_API_KEY = 'not-needed';

export type LlamaServerConfig = {
	baseUrl: string;
	model: string;
	apiKey: string;
	temperature: number;
};

/**
 Removes trailing path or URL separator characters from a string.
 @param value Input path or URL string.
 @param separators Separator characters to strip from the end (defaults to `['/']`).
 @returns String without trailing separator characters.
 */
export function trimTrailingSeparators(
	value: string,
	separators: readonly string[] = ['/'],
): string {
	let end = value.length;
	while (end > 0 && separators.includes(value[end - 1] ?? '')) {
		end -= 1;
	}

	return value.slice(0, end);
}

/**
 Resolves `llama serve` connection configuration from environment variables and defaults.
 @param environment Environment mapping to read `TIMEBOX_LLM_*` overrides from.
 @returns Normalized connection settings.
 */
export function resolveLlamaServerConfig(
	environment: NodeJS.ProcessEnv = process.env,
): LlamaServerConfig {
	const rawBaseUrl = environment['TIMEBOX_LLM_BASE_URL']?.trim() ?? '';
	const rawModel = environment['TIMEBOX_LLM_MODEL']?.trim() ?? '';
	const rawApiKey = environment['TIMEBOX_LLM_API_KEY']?.trim() ?? '';
	const rawTemperature = environment['TIMEBOX_LLM_TEMPERATURE']?.trim() ?? '';
	const parsedTemperature =
		rawTemperature.length > 0 ? Number(rawTemperature) : NaN;

	return {
		baseUrl:
			rawBaseUrl.length > 0
				? trimTrailingSeparators(rawBaseUrl, ['/'])
				: DEFAULT_LLM_BASE_URL,
		model: rawModel.length > 0 ? rawModel : DEFAULT_LLM_MODEL,
		apiKey: rawApiKey.length > 0 ? rawApiKey : DEFAULT_LLM_API_KEY,
		temperature:
			Number.isFinite(parsedTemperature) && parsedTemperature >= 0
				? parsedTemperature
				: 0,
	};
}
