import assert from 'node:assert/strict';
import test from 'node:test';
import {failure, success} from '../../core/result.js';
import type {TimerSnapshot, Workflow} from '../../core/index.js';
import {WorkflowStore} from '../../core/workflow-store.js';
import {expectValue, withTempDirectory, workflowInput} from '../../core/test/helpers.js';
import {createWorkflowTools, type WorkflowAgentEvent, type WorkflowAgentHost} from '../tools.js';

function createTestHost(directory: string) {
	const store = new WorkflowStore(directory);
	const events: WorkflowAgentEvent[] = [];
	const snapshot: TimerSnapshot = {workflow: '', remainingSeconds: 0, muted: false, running: false};

	const host: WorkflowAgentHost = {
		store,
		async startWorkflow(name) {
			if (snapshot.running) return failure('A workflow is already running.');
			const found = await store.read(name);
			if (!found.ok) return found;
			snapshot.workflow = found.value.name;
			snapshot.remainingSeconds = found.value.duration_minutes * 60;
			snapshot.running = true;
			return success(found.value);
		},
		addTime(minutes) {
			if (!snapshot.running) return failure('No workflow timer is running.');
			snapshot.remainingSeconds += minutes * 60;
			return success({...snapshot});
		},
		muteTimer() {
			snapshot.muted = true;
			return {...snapshot};
		},
		unmuteTimer() {
			snapshot.muted = false;
			return {...snapshot};
		},
		stopWorkflow() {
			if (!snapshot.running) return failure('No workflow is running.');
			snapshot.workflow = '';
			snapshot.remainingSeconds = 0;
			snapshot.running = false;
			return success({...snapshot});
		},
		getTimerSnapshot() {
			return {...snapshot};
		},
		onEvent(event) {
			events.push(event);
		},
	};

	const tools = createWorkflowTools(host);
	const toolByName = new Map<string, (typeof tools)[number]>(tools.map(item => [item.name, item]));
	const invokeTool = async (name: string, args: Record<string, unknown> = {}) => {
		const target = toolByName.get(name);
		assert.ok(target, `Expected tool '${name}' to exist`);
		return String(await (target as unknown as {invoke: (input: Record<string, unknown>) => Promise<unknown>}).invoke(args));
	};

	return {store, events, snapshot, tools, invokeTool};
}

test('createWorkflowTools exposes all TUI workflow actions', () => {
	const store = new WorkflowStore('/tmp/unused-timebox-dir');
	const tools = createWorkflowTools({
		store,
		startWorkflow: async () => failure('unused'),
		addTime: () => failure('unused'),
		muteTimer: () => ({workflow: '', remainingSeconds: 0, muted: true, running: false}),
		unmuteTimer: () => ({workflow: '', remainingSeconds: 0, muted: false, running: false}),
		stopWorkflow: () => failure('unused'),
		getTimerSnapshot: () => ({workflow: '', remainingSeconds: 0, muted: false, running: false}),
	});

	assert.deepEqual(tools.map(item => item.name).sort(), [
		'add_workflow_time',
		'create_workflow',
		'delete_workflow',
		'edit_workflow',
		'get_workflow_status',
		'list_workflows',
		'mute_timer_alerts',
		'run_workflow',
		'set_workflow_run_status',
		'show_workflow',
		'stop_workflow',
		'unmute_timer_alerts',
	]);
});

test('workflow CRUD and status tools persist changes and emit events', async () => {
	await withTempDirectory(async directory => {
		const {store, events, invokeTool} = createTestHost(directory);

		const createdRaw = await invokeTool('create_workflow', {
			name: 'Deep Work',
			durationMinutes: 30,
			apps: ['code'],
			webUrls: ['https://example.com'],
		});
		const created = JSON.parse(createdRaw) as {workflow: Workflow};
		assert.equal(created.workflow.name, 'deep-work');
		assert.equal(created.workflow.duration_minutes, 30);
		assert.deepEqual(created.workflow.files, []);

		const listed = JSON.parse(await invokeTool('list_workflows')) as {workflows: string[]};
		assert.deepEqual(listed.workflows, ['deep-work']);

		// Partial edit preserves existing apps and web_urls.
		const edited = JSON.parse(await invokeTool('edit_workflow', {
			name: 'Deep Work',
			durationMinutes: 45,
		})) as {workflow: Workflow};
		assert.equal(edited.workflow.duration_minutes, 45);
		assert.deepEqual(edited.workflow.apps, ['code']);
		assert.deepEqual(edited.workflow.web_urls, ['https://example.com']);

		const shown = JSON.parse(await invokeTool('show_workflow', {name: 'deep-work'})) as Workflow;
		assert.equal(shown.duration_minutes, 45);

		const shownAll = JSON.parse(await invokeTool('show_workflow', {})) as {workflows: Workflow[]};
		assert.equal(shownAll.workflows.length, 1);

		await invokeTool('set_workflow_run_status', {name: 'deep work', isRun: true});
		const status = JSON.parse(await invokeTool('get_workflow_status')) as {runToday: string[]; notRunYet: string[]};
		assert.deepEqual(status.runToday, ['deep-work']);
		assert.deepEqual(status.notRunYet, []);

		await invokeTool('delete_workflow', {name: 'Deep Work'});
		assert.deepEqual(expectValue(await store.listNames()), []);

		assert.deepEqual(events.map(event => event.type), [
			'created',
			'updated',
			'run_status_changed',
			'deleted',
		]);
	});
});

test('workflow runtime tools update live timer state and emit events', async () => {
	await withTempDirectory(async directory => {
		const {store, events, snapshot, invokeTool} = createTestHost(directory);
		await store.create(workflowInput('Morning'));

		const stoppedWhenIdle = await invokeTool('stop_workflow');
		assert.match(stoppedWhenIdle, /No workflow is running/i);

		const started = JSON.parse(await invokeTool('run_workflow', {name: 'Morning'})) as {activeTimer: TimerSnapshot};
		assert.equal(started.activeTimer.running, true);
		assert.equal(started.activeTimer.workflow, 'morning');
		assert.equal(snapshot.remainingSeconds, 1500);

		const added = JSON.parse(await invokeTool('add_workflow_time', {minutes: 5})) as {activeTimer: TimerSnapshot};
		assert.equal(added.activeTimer.remainingSeconds, 1800);

		const muted = JSON.parse(await invokeTool('mute_timer_alerts')) as {activeTimer: TimerSnapshot};
		assert.equal(muted.activeTimer.muted, true);

		const unmuted = JSON.parse(await invokeTool('unmute_timer_alerts')) as {activeTimer: TimerSnapshot};
		assert.equal(unmuted.activeTimer.muted, false);

		const stopped = JSON.parse(await invokeTool('stop_workflow')) as {activeTimer: TimerSnapshot};
		assert.equal(stopped.activeTimer.running, false);

		assert.deepEqual(events.map(event => event.type), [
			'started',
			'time_added',
			'muted',
			'unmuted',
			'stopped',
		]);
	});
});

test('tools return readable errors for invalid names or missing workflows without throwing', async () => {
	await withTempDirectory(async directory => {
		const {events, invokeTool} = createTestHost(directory);

		const badName = await invokeTool('show_workflow', {name: 'bad!name'});
		assert.match(badName, /Invalid workflow name/i);

		const missing = await invokeTool('delete_workflow', {name: 'does-not-exist'});
		assert.match(missing, /not found/i);

		const editMissing = await invokeTool('edit_workflow', {name: 'does-not-exist', durationMinutes: 10});
		assert.match(editMissing, /not found/i);

		const addIdle = await invokeTool('add_workflow_time', {minutes: 5});
		assert.match(addIdle, /No workflow timer is running/i);

		assert.equal(events.length, 0);
	});
});
