import {mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {BaseChatModel} from '@langchain/core/language_models/chat_models';
import {createTimeboxCore, type TimeboxLogger} from '../../core/index.js';
import {createTimeboxAgent} from '../agent.js';
import type {LlamaServerConfig} from '../model.js';

/**
Name of the single temporary workflow created, manipulated, and deleted by the eval suite.
*/
export const EVAL_WORKFLOW_NAME = 'eval-focus';

export type EvalStepResult = {
	step: string;
	passed: boolean;
	durationMs: number;
	reply: string;
	error?: string;
};

export type EvalSummary = {
	passed: number;
	total: number;
	results: EvalStepResult[];
};

export type RunTimeboxEvalOptions = {
	model?: BaseChatModel;
	modelConfig?: Partial<LlamaServerConfig>;
	logger?: TimeboxLogger;
};

/**
 Runs an end-to-end eval against `createTimeboxAgent` using an isolated temporary workflow store.
 Creates one dummy workflow (`eval-focus`), inspects status, runs it, toggles alerts, stops it,
 and deletes it so no workflow files are left behind.
 @param options Optional model override (for example, a scripted test model) or `llama serve` config.
 @returns Per-step results and overall pass count.
 */
export async function runTimeboxEval(
	options: RunTimeboxEvalOptions = {},
): Promise<EvalSummary> {
	const directory = await mkdtemp(path.join(os.tmpdir(), 'timebox-eval-'));
	const {store, runner} = createTimeboxCore(directory, {
		...(options.logger && {logger: options.logger}),
		executeAction: async () => ({ok: true, value: undefined}),
		speak() {
			// Suppress audible TTS during eval runs.
		},
	});

	const agent = createTimeboxAgent({
		...(options.model && {model: options.model}),
		...(options.modelConfig && {modelConfig: options.modelConfig}),
		...(options.logger && {logger: options.logger}),
		core: {store, runner},
	});

	const results: EvalStepResult[] = [];

	const runStep = async (
		step: string,
		prompt: string,
		verify: (reply: string) => Promise<string | undefined>,
	) => {
		const start = Date.now();
		const response = await agent.promptAgent(prompt);
		const durationMs = Date.now() - start;
		if (!response.ok) {
			results.push({
				step,
				passed: false,
				durationMs,
				reply: '',
				error: response.message,
			});
			return;
		}

		const error = await verify(response.value);
		results.push({
			step,
			passed: error === undefined,
			durationMs,
			reply: response.value,
			...(error !== undefined && {error}),
		});
	};

	try {
		await runStep(
			'create_workflow',
			`Create a workflow named ${EVAL_WORKFLOW_NAME} for 25 minutes with app notes and web URL https://example.com.`,
			async () => {
				const found = await store.show(EVAL_WORKFLOW_NAME);
				if (!found.ok) {
					return `Workflow was not created: ${found.message}`;
				}

				const workflow = found.value[0];
				if (!workflow) {
					return 'Workflow was not created.';
				}

				if (workflow.duration_minutes !== 25) {
					return `Expected duration 25, got ${workflow.duration_minutes}.`;
				}

				if (!workflow.apps.includes('notes')) {
					return `Expected app 'notes', got ${JSON.stringify(workflow.apps)}.`;
				}

				if (!workflow.web_urls.includes('https://example.com')) {
					return `Expected URL 'https://example.com', got ${JSON.stringify(workflow.web_urls)}.`;
				}

				if (workflow.is_run) {
					return 'Newly created workflow should start with is_run=false.';
				}

				return undefined;
			},
		);

		await runStep(
			'check_status',
			'Check my workflow status and list which workflows are not run yet.',
			async reply =>
				reply.toLowerCase().includes(EVAL_WORKFLOW_NAME)
					? undefined
					: `Expected status reply to mention '${EVAL_WORKFLOW_NAME}'.`,
		);

		await runStep(
			'run_and_alerts_off',
			`Start the ${EVAL_WORKFLOW_NAME} workflow and turn timer alerts off.`,
			async () => {
				const status = runner.getStatus();
				if (!status.running || status.workflow !== EVAL_WORKFLOW_NAME) {
					return `Expected timer running for '${EVAL_WORKFLOW_NAME}', got ${JSON.stringify(status)}.`;
				}

				if (status.alertsEnabled) {
					return 'Expected timer alerts to be off (alertsEnabled=false).';
				}

				return undefined;
			},
		);

		await runStep(
			'alerts_on_and_stop',
			'Turn timer alerts back on and stop the running workflow.',
			async () => {
				const status = runner.getStatus();
				if (!status.alertsEnabled) {
					return 'Expected timer alerts to be on (alertsEnabled=true).';
				}

				if (status.running) {
					return 'Expected the running workflow timer to be stopped.';
				}

				const found = await store.show(EVAL_WORKFLOW_NAME);
				if (!found.ok) {
					return found.message;
				}

				if (!found.value[0]?.is_run) {
					return 'Stopped workflow should remain marked complete (is_run=true).';
				}

				return undefined;
			},
		);

		await runStep(
			'delete_workflow',
			`Delete the ${EVAL_WORKFLOW_NAME} workflow.`,
			async () => {
				const remaining = await store.show();
				if (!remaining.ok) {
					return remaining.message;
				}

				if (remaining.value.length > 0) {
					return `Expected no workflows left after deletion, found: ${remaining.value.map(item => item.name).join(', ')}.`;
				}

				return undefined;
			},
		);
	} finally {
		runner.quit();
		agent.dispose();
		await rm(directory, {recursive: true, force: true});
	}

	return {
		passed: results.filter(result => result.passed).length,
		total: results.length,
		results,
	};
}
