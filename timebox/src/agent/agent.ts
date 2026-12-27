import {
	countTokensApproximately,
	createAgent,
	HumanMessage,
	modelCallLimitMiddleware,
	trimMessages,
	type AnyAgentMiddleware,
	type BaseMessage,
} from 'langchain';
import type {BaseChatModel} from '@langchain/core/language_models/chat_models';
import type {Result} from '../core/index.js';
import {createLlamaCppModel} from './llama-server.js';
import {resolveLlamaServerConfig, type LlamaServerConfig} from './model.js';
import {createWorkflowTools, type WorkflowAgentCore} from './tools.js';

/**
Default system prompt guiding the Timebox ReAct agent.
*/
export const TIMEBOX_SYSTEM_PROMPT = [
	'You are the Timebox assistant inside a terminal workflow timer app.',
	'Use the provided tools to create, show, delete, or run workflows, turn timer alerts on or off, or stop a running workflow.',
	'Always use tool results rather than guessing workflow names, settings, or timer status.',
	'Starting a workflow marks it complete for today automatically.',
	'Workflow store commands (create, show, delete) cannot run while a workflow timer is active; alerts can be toggled anytime.',
	'There is no edit tool or quit tool: to edit a workflow, tell the user to edit its JSON file in ~/.timebox/workflows/<name>.json (or $TIMEBOX_DATA_DIR/<name>.json).',
	'Workflow names are normalized to lowercase with hyphens; when creating a workflow, ask briefly if the name or duration in minutes is missing.',
	'Keep responses concise and plain text for a terminal UI.',
].join('\n');

const DEFAULT_MAX_MODEL_CALLS_PER_RUN = 8;
const DEFAULT_MAX_HISTORY_TOKENS = 4000;

export type TimeboxAgentTools = ReturnType<typeof createWorkflowTools>;

export type TimeboxAgentOptions = {
	core?: WorkflowAgentCore;
	tools?: TimeboxAgentTools;
	model?: BaseChatModel;
	modelConfig?: Partial<LlamaServerConfig>;
	systemPrompt?: string;
	maxModelCallsPerRun?: number;
	maxHistoryTokens?: number;
};

export type TimeboxAgent = {
	/**
	Sends one user message through the agent and returns the assistant's reply or an error message.
	*/
	promptAgent: (message: string) => Promise<Result<string>>;
	/**
	Releases underlying resources (such as the Docker sandbox container and managed llama.cpp server).
	*/
	dispose: () => void;
};

/**
 Builds a LangChain JS ReAct agent wired to Timebox's 6 workflow tools.
 @param options Workflow core or proxy tools, optional injected chat model, and tuning overrides.
 @returns Stateful agent exposing `promptAgent()` and `dispose()`.
 */
export function createTimeboxAgent(options: TimeboxAgentOptions): TimeboxAgent {
	const modelConfig = {
		...resolveLlamaServerConfig(),
		...options.modelConfig,
	};
	const model = options.model ?? createLlamaCppModel(modelConfig);
	const tools =
		options.tools ??
		(options.core ? createWorkflowTools(options.core) : undefined);
	if (!tools) {
		throw new Error('createTimeboxAgent requires either `core` or `tools`.');
	}

	const maxCalls =
		options.maxModelCallsPerRun ?? DEFAULT_MAX_MODEL_CALLS_PER_RUN;
	const maxHistoryTokens =
		options.maxHistoryTokens ?? DEFAULT_MAX_HISTORY_TOKENS;
	const hasLlamaConfig =
		options.model === undefined || options.modelConfig !== undefined;
	// `modelCallLimitMiddleware` uses zod/v3 internally, whose types collapse under zod v4.
	const createModelCallLimit = modelCallLimitMiddleware as unknown as (config: {
		runLimit?: number;
		exitBehavior?: 'error' | 'end';
	}) => AnyAgentMiddleware;
	const agent = createAgent({
		model,
		tools,
		systemPrompt: options.systemPrompt ?? TIMEBOX_SYSTEM_PROMPT,
		middleware: [
			createModelCallLimit({
				runLimit: maxCalls,
				exitBehavior: 'error',
			}),
		],
	});

	let history: BaseMessage[] = [];

	return {
		async promptAgent(message: string): Promise<Result<string>> {
			const trimmed = message.trim();
			if (trimmed.length === 0) {
				return {ok: false, message: 'Message cannot be empty.'};
			}

			try {
				const result = await agent.invoke({
					messages: [...history, new HumanMessage(trimmed)],
				});
				history = await trimMessages(result.messages, {
					maxTokens: maxHistoryTokens,
					tokenCounter: countTokensApproximately,
					strategy: 'last',
					startOn: 'human',
				});
				const reply = extractFinalReply(result.messages);
				return {ok: true, value: reply.length > 0 ? reply : 'Done.'};
			} catch (error) {
				return {
					ok: false,
					message: formatAgentError(
						error,
						hasLlamaConfig ? modelConfig : undefined,
					),
				};
			}
		},
		dispose(): void {
			history = [];
		},
	};
}

/**
Extracts printable text from the last assistant message returned by the agent.
*/
function extractFinalReply(messages: BaseMessage[]): string {
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = messages[index];
		if (message?.type !== 'ai') {
			continue;
		}

		const text = message.text.trim();
		if (text.length > 0) {
			return text;
		}
	}

	return '';
}

/**
Formats connection and runtime errors into an actionable message for the TUI.
*/
function formatAgentError(
	error: unknown,
	llamaConfig: LlamaServerConfig | undefined,
): string {
	const raw = error instanceof Error ? error.message : String(error);
	if (/econnrefused|fetch failed|connection error|enotfound/iv.test(raw)) {
		return llamaConfig
			? `Could not reach llama.cpp at ${llamaConfig.baseUrl} (model: ${llamaConfig.model}). Check TIMEBOX_LLAMA_DIR or TIMEBOX_LLM_BASE_URL.`
			: 'Could not reach the configured model endpoint.';
	}

	if (
		(error instanceof Error &&
			error.name === 'ModelCallLimitMiddlewareError') ||
		/recursion limit/iv.test(raw)
	) {
		return 'Agent stopped after too many tool steps. Please try a simpler or more specific request.';
	}

	return `Agent error: ${raw}`;
}
