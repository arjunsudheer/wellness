import assert from 'node:assert/strict';
import test from 'node:test';
import {
	commandForAction,
	isWslEnvironment,
	speechCommandsForMessage,
	WorkflowRunner,
} from '../workflow-runner.js';
import {WorkflowStore, type WorkflowAction} from '../workflow-store.js';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {expectValue, withTemporaryDirectory, workflowInput} from './helpers.js';

void test('commandForAction and speechCommandsForMessage map platform commands accurately', () => {
	assert.deepEqual(
		commandForAction({type: 'open_app', app: 'Notes'}, 'darwin', false),
		['open', ['-a', 'Notes']],
	);
	assert.deepEqual(
		commandForAction(
			{type: 'open_url', url: 'https://example.com'},
			'linux',
			false,
		),
		['xdg-open', ['https://example.com']],
	);
	assert.deepEqual(
		commandForAction({type: 'open_file', path: 'C:\\a.txt'}, 'win32', false),
		['explorer.exe', ['C:\\a.txt']],
	);
	const wslCommand = commandForAction(
		{type: 'open_app', app: 'notepad'},
		'linux',
		true,
	);
	assert.equal(wslCommand[0], 'powershell.exe');
	assert.match(wslCommand[1].join(' '), /Start-Process/v);

	assert.equal(
		// eslint-disable-next-line @typescript-eslint/naming-convention -- Env var key.
		isWslEnvironment({WSL_DISTRO_NAME: 'Ubuntu'}, '6.1.0-generic'),
		true,
	);
	assert.equal(isWslEnvironment({}, '6.1.0-generic'), false);

	assert.deepEqual(speechCommandsForMessage('Hi', 'darwin', false), [
		['say', ['Hi']],
	]);
	assert.equal(speechCommandsForMessage('Hi', 'linux', false).length, 3);
	assert.equal(
		speechCommandsForMessage('Hi', 'linux', true)[0]?.[0],
		'powershell.exe',
	);
});

void test('WorkflowRunner run marks is_run, launches actions sequentially, fires alerts, and completes', async () => {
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
		const executed: WorkflowAction[] = [];
		const events: string[] = [];
		const spoken: string[] = [];

		const runner = new WorkflowRunner(store, {
			now: () => now,
			tickMilliseconds: 10,
			async executeAction(action) {
				executed.push(action);
				return {ok: true, value: undefined};
			},
			onEvent(message) {
				events.push(message);
			},
			speak(message) {
				spoken.push(message);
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

		// Wait briefly for async launch actions and timer setup.
		await new Promise(resolve => {
			setTimeout(resolve, 25);
		});
		assert.deepEqual(executed, [
			{type: 'open_app', app: 'notes'},
			{type: 'open_url', url: 'https://example.com'},
		]);

		// Cross 5-minute threshold.
		now = 65_000;
		await new Promise(resolve => {
			setTimeout(resolve, 25);
		});
		assert.ok(events.some(event => event.includes('5 minutes left')));
		assert.ok(spoken.some(line => line.includes('5 minutes left')));

		// Mute alerts and cross 1-minute threshold.
		expectValue(runner.setAlerts(false));
		now = 305_000;
		await new Promise(resolve => {
			setTimeout(resolve, 25);
		});
		assert.ok(events.some(event => event.includes('1 minute left')));
		assert.equal(
			spoken.some(line => line.includes('1 minute left')),
			false,
		);

		// Complete timer.
		now = 365_000;
		await new Promise(resolve => {
			setTimeout(resolve, 25);
		});
		assert.equal(runner.getStatus().running, false);
		assert.ok(events.some(event => event.includes('Timer finished')));

		// Store commands work again after completion.
		const reloaded = expectValue(await store.show('focus'));
		assert.equal(reloaded[0]?.is_run, true);
	});
});

void test('WorkflowRunner allows setAlerts anytime, cancels mid-launch on stop, and calls onQuit', async () => {
	await withTemporaryDirectory(async directory => {
		const store = new WorkflowStore(directory);
		expectValue(
			await store.create(workflowInput('Slow', {apps: ['app-1', 'app-2']})),
		);

		let isQuitCalled = false;
		const events: string[] = [];
		const executed: string[] = [];
		let deferredLaunch = Promise.withResolvers<void>();

		const runner = new WorkflowRunner(store, {
			tickMilliseconds: 10,
			onEvent(message) {
				events.push(message);
			},
			onQuit() {
				isQuitCalled = true;
			},
			async executeAction(action) {
				if (action.type === 'open_app') {
					executed.push(action.app);
				}

				await deferredLaunch.promise;
				return {ok: true, value: undefined};
			},
		});
		store.bindRunningCheck(() => runner.getStatus().running);

		// SetAlerts works while idle.
		assert.equal(expectValue(runner.setAlerts(false)).alertsEnabled, false);
		assert.equal(expectValue(runner.setAlerts(true)).alertsEnabled, true);
		assert.equal(runner.stop().ok, false);

		// Stop while launching cancels before the second action runs.
		expectValue(await runner.run('slow'));
		assert.equal(runner.getStatus().running, true);
		const stopped = expectValue(runner.stop());
		assert.equal(stopped.running, false);
		deferredLaunch.resolve();
		deferredLaunch = Promise.withResolvers<void>();
		await new Promise(resolve => {
			setTimeout(resolve, 20);
		});
		assert.deepEqual(executed, ['app-1']);
		assert.ok(events.some(event => event.includes('Stopped slow')));

		expectValue(runner.quit());
		assert.equal(isQuitCalled, true);
	});
});
