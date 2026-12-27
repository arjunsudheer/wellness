import assert from 'node:assert/strict';
import test from 'node:test';
import {AIMessage, type BaseMessage} from 'langchain';
import {BaseChatModel} from '@langchain/core/language_models/chat_models';
import type {ChatResult} from '@langchain/core/outputs';
import {createTimeboxCore} from '../../core/index.js';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {withTemporaryDirectory} from '../../core/test/helpers.js';
import {createTimeboxAgent} from '../agent.js';

class ScriptedModel extends BaseChatModel {
	private index = 0;
	private readonly replies: AIMessage[];
	readonly seenCounts: number[] = [];

	constructor(replies: AIMessage[]) {
		super({});
		this.replies = replies;
	}

	// eslint-disable-next-line unicorn/prefer-private-class-fields
	_llmType(): string {
		return 'scripted-test';
	}

	override bindTools() {
		return this;
	}

	// eslint-disable-next-line unicorn/prefer-private-class-fields
	async _generate(messages: BaseMessage[]): Promise<ChatResult> {
		this.seenCounts.push(messages.length);
		const message = this.replies[this.index++] ?? new AIMessage('Done.');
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

void test('createTimeboxAgent runs tool calls via promptAgent and rejects blank input', async () => {
	await withTemporaryDirectory(async directory => {
		const core = createTimeboxCore(directory, {
			executeAction: async () => ({ok: true, value: undefined}),
			speak() {
				// No-op in tests.
			},
		});
		const model = new ScriptedModel([
			new AIMessage({
				content: '',
				// eslint-disable-next-line @typescript-eslint/naming-convention
				tool_calls: [
					{
						id: 'call-1',
						name: 'create_workflow',
						args: {name: 'Study', durationMinutes: 20},
					},
				],
			}),
			new AIMessage('Created study workflow.'),
		]);

		const agent = createTimeboxAgent({core, model});
		const blankReply = await agent.promptAgent(' '.repeat(3));
		assert.equal(blankReply.ok, false);

		const reply = await agent.promptAgent('Create a 20 minute study workflow');
		assert.deepEqual(reply, {ok: true, value: 'Created study workflow.'});

		const stored = await core.store.show('study');
		assert.equal(stored.ok, true);
		core.runner.quit();
		agent.dispose();
	});
});

void test('createTimeboxAgent enforces maxModelCallsPerRun and trims long histories', async () => {
	await withTemporaryDirectory(async directory => {
		const core = createTimeboxCore(directory);
		const loopModel = new ScriptedModel([
			new AIMessage({
				content: '',
				// eslint-disable-next-line @typescript-eslint/naming-convention
				tool_calls: [{id: '1', name: 'show_workflow', args: {}}],
			}),
			new AIMessage({
				content: '',
				// eslint-disable-next-line @typescript-eslint/naming-convention
				tool_calls: [{id: '2', name: 'show_workflow', args: {}}],
			}),
		]);

		const limitedAgent = createTimeboxAgent({
			core,
			model: loopModel,
			maxModelCallsPerRun: 1,
		});
		const failed = await limitedAgent.promptAgent('Loop forever');
		assert.equal(failed.ok, false);
		assert.match(failed.message, /too many tool steps/iv);

		const chatModel = new ScriptedModel([
			new AIMessage('A'.repeat(400)),
			new AIMessage('B'.repeat(400)),
			new AIMessage('C'.repeat(400)),
		]);
		const trimmingAgent = createTimeboxAgent({
			core,
			model: chatModel,
			maxHistoryTokens: 50,
		});
		await trimmingAgent.promptAgent('First');
		await trimmingAgent.promptAgent('Second');
		await trimmingAgent.promptAgent('Third');
		// After trimming, history does not keep growing unboundedly.
		assert.ok((chatModel.seenCounts.at(-1) ?? 0) <= 3);
	});
});
