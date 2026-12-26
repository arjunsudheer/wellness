import assert from 'node:assert/strict';
import test from 'node:test';
import {AIMessage, type BaseMessage} from 'langchain';
import {BaseChatModel} from '@langchain/core/language_models/chat_models';
import type {ChatResult} from '@langchain/core/outputs';
import {EVAL_WORKFLOW_NAME, runTimeboxEval} from '../eval/eval-runner.js';

/**
Deterministic scripted chat model used to verify the Timebox eval harness without a live LLM.
*/
class ScriptedEvalModel extends BaseChatModel {
	private step = 0;
	private readonly replies: AIMessage[];

	constructor(replies: AIMessage[]) {
		super({});
		this.replies = replies;
	}

	// eslint-disable-next-line unicorn/prefer-private-class-fields
	_llmType(): string {
		return 'scripted-eval';
	}

	override bindTools() {
		return this;
	}

	// eslint-disable-next-line unicorn/prefer-private-class-fields
	async _generate(_messages: BaseMessage[]): Promise<ChatResult> {
		const message = this.replies[this.step++] ?? new AIMessage('Done.');
		return {
			generations: [
				{
					text: typeof message.content === 'string' ? message.content : '',
					message,
				},
			],
		};
	}
}

void test('runTimeboxEval runs create, status, run/alerts, stop, and delete lifecycle in isolation', async () => {
	const model = new ScriptedEvalModel([
		new AIMessage({
			content: '',
			// eslint-disable-next-line @typescript-eslint/naming-convention
			tool_calls: [
				{
					id: '1',
					name: 'create_workflow',
					args: {
						name: EVAL_WORKFLOW_NAME,
						durationMinutes: 25,
						apps: ['notes'],
						webUrls: ['https://example.com'],
					},
				},
			],
		}),
		new AIMessage('Created eval-focus.'),
		new AIMessage({
			content: '',
			// eslint-disable-next-line @typescript-eslint/naming-convention
			tool_calls: [{id: '2', name: 'get_workflow_status', args: {}}],
		}),
		new AIMessage('Not run yet: eval-focus.'),
		new AIMessage({
			content: '',
			// eslint-disable-next-line @typescript-eslint/naming-convention
			tool_calls: [
				{id: '3', name: 'run_workflow', args: {name: EVAL_WORKFLOW_NAME}},
				{id: '4', name: 'set_timer_alerts', args: {enabled: false}},
			],
		}),
		new AIMessage('Started eval-focus and turned alerts off.'),
		new AIMessage({
			content: '',
			// eslint-disable-next-line @typescript-eslint/naming-convention
			tool_calls: [
				{id: '5', name: 'set_timer_alerts', args: {enabled: true}},
				{id: '6', name: 'stop_workflow', args: {}},
			],
		}),
		new AIMessage('Turned alerts on and stopped eval-focus.'),
		new AIMessage({
			content: '',
			// eslint-disable-next-line @typescript-eslint/naming-convention
			tool_calls: [
				{id: '7', name: 'delete_workflow', args: {name: EVAL_WORKFLOW_NAME}},
			],
		}),
		new AIMessage('Deleted eval-focus.'),
	]);

	const summary = await runTimeboxEval({model});
	assert.equal(summary.total, 5);
	assert.equal(summary.passed, 5, JSON.stringify(summary.results, null, 2));
});
