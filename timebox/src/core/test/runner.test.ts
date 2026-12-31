import assert from 'node:assert/strict';
import test from 'node:test';
import type {WorkflowPlatform} from '../platform.js';
import {WorkflowRunner} from '../workflow-runner.js';
import {
	WorkflowStore,
	type Result,
	type WorkflowAction,
} from '../workflow-store.js';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {expectValue, withTemporaryDirectory, workflowInput} from './helpers.js';

class FakePlatform implements WorkflowPlatform {
	private readonly onAction: (action: WorkflowAction) => Promise<Result<void>>;
	readonly executed: WorkflowAction[] = [];
	readonly spoken: string[] = [];

	constructor(
		onAction: (action: WorkflowAction) => Promise<Result<void>> = async () => ({
			ok: true,
			value: undefined,
		}),
	) {
		this.onAction = onAction;
	}

	async executeAction(action: WorkflowAction): Promise<Result<void>> {
		this.executed.push(action);
		return this.onAction(action);
	}

	async speak(message: string): Promise<Result<void>> {
		this.spoken.push(message);
		return {ok: true, value: undefined};
	}
}

/**
Waits briefly so async launch actions and interval ticks execute.
*/
async function delay(milliseconds: number): Promise<void> {
	await new Promise(resolve => {
		setTimeout(resolve, milliseconds);
	});
}

void test('WorkflowRunner opens actions sequentially, starts timer, fires alerts, and completes', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		expectValue(
			await store.create(
				workflowInput('Focus', {
					durationMinutes: 6,
					apps: ['notes'],
					webUrls: ['https://example.com'],
				}),
			),
		);

		let now = 0;
		const platform = new FakePlatform();
		const events: string[] = [];

		const runner = new WorkflowRunner(store, {
			now: () => now,
			tickMilliseconds: 10,
			platform,
			onEvent(message) {
				events.push(message);
			},
		});
		store.bindRunningCheck(() => runner.getStatus().running);

		const started = expectValue(await runner.run('FOCUS'));
		assert.equal(started.name, 'focus');
		assert.equal(started.is_run, true);
		assert.equal(runner.getStatus().running, true);

		// Second run is blocked while active.
		const secondRun = await runner.run('focus');
		assert.equal(secondRun.ok, false);

		await delay(25);
		assert.deepEqual(platform.executed, [
			{type: 'open_app', app: 'notes'},
			{type: 'open_url', url: 'https://example.com'},
		]);

		// Cross 5-minute threshold.
		now = 65_000;
		await delay(25);
		assert.ok(events.some(event => event.includes('5 minutes left')));
		assert.ok(platform.spoken.some(line => line.includes('5 minutes left')));

		// Mute alerts and cross 1-minute threshold.
		expectValue(runner.setAlerts(false));
		now = 305_000;
		await delay(25);
		assert.ok(events.some(event => event.includes('1 minute left')));
		assert.equal(
			platform.spoken.some(line => line.includes('1 minute left')),
			false,
		);

		// Complete timer.
		now = 365_000;
		await delay(25);
		assert.equal(runner.getStatus().running, false);
		assert.ok(events.some(event => event.includes('Timer finished')));

		// Store commands work again after completion.
		const reloaded = expectValue(await store.show('focus'));
		assert.equal(reloaded[0]?.is_run, true);
	});
});

void test('WorkflowRunner allows setAlerts anytime, cancels stale mid-launch run safely, and cleans up on quit', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		expectValue(
			await store.create(workflowInput('Slow', {apps: ['app-1', 'app-2']})),
		);
		expectValue(await store.create(workflowInput('Fast', {apps: ['fast-1']})));

		const events: string[] = [];
		const deferred = Promise.withResolvers<void>();
		const platform = new FakePlatform(async action => {
			if (action.type === 'open_app' && action.app === 'app-1') {
				await deferred.promise;
			}

			return {ok: true, value: undefined};
		});

		const runner = new WorkflowRunner(store, {
			tickMilliseconds: 10,
			platform,
			onEvent(message) {
				events.push(message);
			},
		});
		store.bindRunningCheck(() => runner.getStatus().running);

		assert.equal(expectValue(runner.setAlerts(false)).alertsEnabled, false);
		assert.equal(expectValue(runner.setAlerts(true)).alertsEnabled, true);
		assert.equal(runner.stop().ok, false);

		// Stop 'slow' mid-launch and immediately start 'fast'.
		expectValue(await runner.run('slow'));
		assert.equal(runner.getStatus().running, true);
		assert.equal(runner.getStatus().remainingSeconds, 25 * 60);
		expectValue(runner.stop());
		expectValue(await runner.run('fast'));

		// Release the stale launch; 'app-2' must never run and 'fast' must stay active.
		deferred.resolve();
		await delay(30);
		assert.deepEqual(platform.executed, [
			{type: 'open_app', app: 'app-1'},
			{type: 'open_app', app: 'fast-1'},
		]);
		assert.equal(runner.getStatus().workflow, 'fast');
		assert.ok(events.some(event => event.includes('Stopped slow')));

		expectValue(runner.quit());
		assert.equal(runner.getStatus().running, false);
	});
});

void test('WorkflowRunner emits only the most urgent alert on a delayed tick', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		expectValue(
			await store.create(workflowInput('Long', {durationMinutes: 10})),
		);

		let now = 0;
		const events: string[] = [];
		const platform = new FakePlatform();
		const runner = new WorkflowRunner(store, {
			now: () => now,
			tickMilliseconds: 10,
			platform,
			onEvent(message) {
				events.push(message);
			},
		});
		store.bindRunningCheck(() => runner.getStatus().running);

		expectValue(await runner.run('long'));
		await delay(20);

		// Simulate laptop sleep jumping from 10m remaining straight down to 30s remaining.
		now = 570_000;
		await delay(25);
		assert.deepEqual(events, ['1 minute left for long.']);
		assert.deepEqual(platform.spoken, ['1 minute left for long.']);

		expectValue(runner.quit());
	});
});

void test('WorkflowRunner skips redundant 5-minute alert for a 5-minute workflow', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		expectValue(
			await store.create(workflowInput('Five', {durationMinutes: 5})),
		);

		let now = 0;
		const events: string[] = [];
		const platform = new FakePlatform();
		const runner = new WorkflowRunner(store, {
			now: () => now,
			tickMilliseconds: 10,
			platform,
			onEvent(message) {
				events.push(message);
			},
		});
		store.bindRunningCheck(() => runner.getStatus().running);

		expectValue(await runner.run('five'));
		await delay(25);
		assert.deepEqual(events, []);

		now = 245_000;
		await delay(25);
		assert.deepEqual(events, ['1 minute left for five.']);

		expectValue(runner.quit());
	});
});
