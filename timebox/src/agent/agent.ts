import {createAgent, HumanMessage, type BaseMessage} from 'langchain';
import type {BaseChatModel} from '@langchain/core/language_models/chat_models';
import {failure, success, type Result} from '../core/result.js';
import {createLlamaCppModel, resolveLlamaServerConfig, type LlamaServerConfig} from './model.js';
import {createWorkflowTools, type WorkflowAgentHost} from './tools.js';

/** Default system prompt guiding the Timebox ReAct agent. */
export const TIMEBOX_SYSTEM_PROMPT = [
	'You are the Timebox assistant inside a terminal workflow timer app.',
	'Use the provided tools to inspect workflow status, show workflow details, create or delete workflows, start or stop a workflow, mark completion status, or turn timer alerts on or off.',
	'Always use tool results rather than guessing workflow names, settings, or timer status.',
	'Starting a workflow marks it complete for today automatically.',
	'There is no edit tool or add-time tool: to edit a workflow, tell the user to edit its JSON file in ~/.timebox/workflows/<name>.json (or $TIMEBOX_DATA_DIR/<name>.json).',
	'Workflow names are normalized to lowercase with hyphens; when creating a workflow, ask briefly if the name or duration in minutes is missing.',
	'Keep responses concise and plain text for a terminal UI.',
].join('\n');

const DEFAULT_MAX_MODEL_CALLS_PER_RUN = 8;

export type TimeboxAgentTools = ReturnType<typeof createWorkflowTools>;

export type TimeboxAgentOptions = {
	host?: WorkflowAgentHost;
	tools?: TimeboxAgentTools;
	model?: BaseChatModel;
	modelConfig?: Partial<LlamaServerConfig>;
	systemPrompt?: string;
	maxModelCallsPerRun?: number;
};

export type TimeboxAgent = {
	/** Sends one user message through the ReAct agent and returns the assistant's reply. */
	send: (message: string) => Promise<Result<string>>;
	/** Clears conversation history for the current session. */
	reset: () => void;
	/** Releases underlying resources (such as a sandbox container process). */
	dispose?: () => void;
};

/**
 * Builds an official LangChain JS ReAct agent (`createAgent`) wired to Timebox's workflow tools
 * and backed by Gemma 4 E2B served over `llama.cpp` by default.
 * @param options Host callbacks (or proxy tools for the sandbox worker), optional injected model, and overrides.
 * @returns Stateful conversational agent wrapper safe to call from the TUI or sandbox worker.
 */
export function createTimeboxAgent(options: TimeboxAgentOptions): TimeboxAgent {
	const modelConfig = {
		...resolveLlamaServerConfig(),
		...options.modelConfig,
	};
	const model = options.model ?? createLlamaCppModel(modelConfig);
	const tools = options.tools ?? (options.host ? createWorkflowTools(options.host) : undefined);
	if (!tools) {
		throw new Error('createTimeboxAgent requires either `host` or `tools`.');
	}
	const maxCalls = options.maxModelCallsPerRun ?? DEFAULT_MAX_MODEL_CALLS_PER_RUN;
	const agent = createAgent({
		model,
		tools,
		systemPrompt: options.systemPrompt ?? TIMEBOX_SYSTEM_PROMPT,
	});

	let history: BaseMessage[] = [];

	return {
		async send(message: string): Promise<Result<string>> {
			const trimmed = message.trim();
			if (!trimmed) return failure('Message cannot be empty.');

			try {
				const result = await agent.invoke(
					{messages: [...history, new HumanMessage(trimmed)]},
					{recursionLimit: maxCalls * 3 + 2},
				);
				history = result.messages;
				const reply = extractFinalReply(result.messages);
				return success(reply || 'Done.');
			} catch (error) {
				return failure(formatAgentError(error, modelConfig.baseUrl, modelConfig.model));
			}
		},
		reset(): void {
			history = [];
		},
	};
}

/** Extracts printable text from the last assistant message returned by the agent. */
function extractFinalReply(messages: BaseMessage[]): string {
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = messages[index];
		if (!message || message.type !== 'ai') continue;
		const text = extractMessageText(message.content);
		if (text) return text;
	}
	return '';
}

/** Flattens string or block-array LangChain message content into plain terminal text. */
function extractMessageText(content: BaseMessage['content']): string {
	if (typeof content === 'string') return content.trim();
	if (!Array.isArray(content)) return '';
	return content
		.map(block => {
			if (typeof block === 'string') return block;
			if (block && typeof block === 'object' && 'type' in block && block.type === 'text' && 'text' in block && typeof block.text === 'string') {
				return block.text;
			}
			return '';
		})
		.join('')
		.trim();
}

/** Formats connection and runtime errors into an actionable message for the TUI. */
function formatAgentError(error: unknown, baseUrl: string, model: string): string {
	const raw = error instanceof Error ? error.message : String(error);
	if (/ECONNREFUSED|fetch failed|Connection error|ENOTFOUND/i.test(raw)) {
		return `Could not reach the local llama.cpp server at ${baseUrl} (model: ${model}). Start it with \`$HOME/llama.cpp/build/bin/llama serve\` (customize install dir with TIMEBOX_LLAMA_DIR or URL with TIMEBOX_LLM_BASE_URL).`;
	}
	if (/Recursion limit/i.test(raw)) {
		return 'Agent stopped after too many tool steps. Please try a simpler or more specific request.';
	}
	return `Agent error: ${raw}`;
}
