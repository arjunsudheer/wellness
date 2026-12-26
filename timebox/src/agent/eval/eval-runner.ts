import {mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {BaseChatModel} from '@langchain/core/language_models/chat_models';
import {failure, success} from '../../core/result.js';
import {WorkflowStore, type TimerSnapshot} from '../../core/index.js';
import {createTimeboxAgent} from '../agent.js';
import type {LlamaServerConfig} from '../model.js';
import type {WorkflowAgentEvent} from '../tools.js';

/**
Name of the single temporary workflow created, manipulated, and deleted by the eval suite.
*/
export const EVAL_WORKFLOW_NAME = 'eval-focus';

export type EvalStepResult = {
	step: string;
	passed: boolean;
	durationMs: number;
	events: Array<WorkflowAgentEvent['type']>;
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
};

/**
 Runs an end-to-end eval against `createTimeboxAgent` using an isolated temporary workflow store.
 Creates one dummy workflow (`eval-focus`), inspects status, runs it, toggles alerts, stops it,
 and deletes it so no workflow files are left behind.
 @param options Optional model override (e.g. `FakeToolCallingModel` for deterministic tests) or `llama serve` config.
 @returns Per-step results and overall pass count.
 */
export async function runTimeboxEval(
	options: RunTimeboxEvalOptions = {},
): Promise<EvalSummary> {
	const directory = await mkdtemp(path.join(os.tmpdir(), 'timebox-eval-'));
	const store = new WorkflowStore(directory);
	const snapshot: TimerSnapshot = {
		workflow: '',
		remainingSeconds: 0,
		muted: false,
		running: false,
	};
	let stepEvents: Array<WorkflowAgentEvent['type']> = [];

	const agent = createTimeboxAgent({
		...(options.model && {model: options.model}),
		...(options.modelConfig && {modelConfig: options.modelConfig}),
		host: {
			store,
			async startWorkflow(name) {
				if (snapshot.running) {
					return failure('A workflow is already running.');
				}

				const found = await store.read(name);
				if (!found.ok) {
					return found;
				}

				const marked = await store.setRunStatus(found.value.name, true);
				if (!marked.ok) {
					return marked;
				}

				snapshot.workflow = marked.value.name;
				snapshot.remainingSeconds = marked.value.duration_minutes * 60;
				snapshot.running = true;
				return success(marked.value);
			},
			setAlertsEnabled(enabled) {
				snapshot.muted = !enabled;
				return {...snapshot};
			},
			stopWorkflow() {
				if (!snapshot.running) {
					return failure('No workflow is running.');
				}

				snapshot.workflow = '';
				snapshot.remainingSeconds = 0;
				snapshot.running = false;
				return success({...snapshot});
			},
			getTimerSnapshot: () => ({...snapshot}),
			onEvent(event) {
				stepEvents.push(event.type);
			},
		},
	});

	const results: EvalStepResult[] = [];

	const runStep = async (
		step: string,
		prompt: string,
		verify: (
			reply: string,
			events: Array<WorkflowAgentEvent['type']>,
		) => Promise<string | undefined>,
	) => {
		stepEvents = [];
		const start = Date.now();
		const response = await agent.send(prompt);
		const durationMs = Date.now() - start;
		const events = [...stepEvents];
		if (!response.ok) {
			results.push({
				step,
				passed: false,
				durationMs,
				events,
				reply: '',
				error: response.message,
			});
			return;
		}

		const error = await verify(response.value, events);
		results.push({
			step,
			passed: error === undefined,
			durationMs,
			events,
			reply: response.value,
			...(error !== undefined && {error}),
		});
	};

	try {
		await runStep(
			'create_workflow',
			`Create a workflow named ${EVAL_WORKFLOW_NAME} for 25 minutes with app notes and web URL https://example.com.`,
			async () => {
				const found = await store.read(EVAL_WORKFLOW_NAME);
				if (!found.ok) {
					return `Workflow was not created: ${found.message}`;
				}

				if (found.value.duration_minutes !== 25) {
					return `Expected duration 25, got ${found.value.duration_minutes}.`;
				}

				if (!found.value.apps.includes('notes')) {
					return `Expected app 'notes', got ${JSON.stringify(found.value.apps)}.`;
				}

				if (!found.value.web_urls.includes('https://example.com')) {
					return `Expected URL 'https://example.com', got ${JSON.stringify(found.value.web_urls)}.`;
				}

				if (found.value.is_run) {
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
				const found = await store.read(EVAL_WORKFLOW_NAME);
				if (!found.ok) {
					return found.message;
				}

				if (!found.value.is_run) {
					return 'Starting a workflow should mark is_run=true.';
				}

				if (!snapshot.running || snapshot.workflow !== EVAL_WORKFLOW_NAME) {
					return `Expected timer running for '${EVAL_WORKFLOW_NAME}', got ${JSON.stringify(snapshot)}.`;
				}

				if (!snapshot.muted) {
					return 'Expected timer alerts to be off (muted=true).';
				}

				return undefined;
			},
		);

		await runStep(
			'alerts_on_and_stop',
			'Turn timer alerts back on and stop the running workflow.',
			async () => {
				if (snapshot.muted) {
					return 'Expected timer alerts to be on (muted=false).';
				}

				if (snapshot.running) {
					return 'Expected the running workflow timer to be stopped.';
				}

				const found = await store.read(EVAL_WORKFLOW_NAME);
				if (!found.ok) {
					return found.message;
				}

				if (!found.value.is_run) {
					return 'Stopped workflow should remain marked complete (is_run=true).';
				}

				return undefined;
			},
		);

		await runStep(
			'delete_workflow',
			`Delete the ${EVAL_WORKFLOW_NAME} workflow.`,
			async () => {
				const remaining = await store.listNames();
				if (!remaining.ok) {
					return remaining.message;
				}

				if (remaining.value.length > 0) {
					return `Expected no workflows left after deletion, found: ${remaining.value.join(', ')}.`;
				}

				return undefined;
			},
		);
	} finally {
		agent.dispose?.();
		await rm(directory, {recursive: true, force: true});
	}

	return {
		passed: results.filter(result => result.passed).length,
		total: results.length,
		results,
	};
}
