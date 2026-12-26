import assert from 'node:assert/strict';
import test from 'node:test';
import {failure, success} from '../../core/result.js';
import type {TimerSnapshot, Workflow} from '../../core/index.js';
import {WorkflowStore} from '../../core/workflow-store.js';
// eslint-disable-next-line node-test/no-import-test-files
import {
	expectValue,
	withTemporaryDirectory,
	workflowInput,
} from '../../core/test/helpers.js';
import {
	createWorkflowTools,
	type WorkflowAgentEvent,
	type WorkflowAgentHost,
} from '../tools.js';

function createTestHost(directory: string) {
	const store = new WorkflowStore(directory);
	const events: WorkflowAgentEvent[] = [];
	const snapshot: TimerSnapshot = {
		workflow: '',
		remainingSeconds: 0,
		muted: false,
		running: false,
	};

	const host: WorkflowAgentHost = {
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
		getTimerSnapshot() {
			return {...snapshot};
		},
		onEvent(event) {
			events.push(event);
		},
	};

	const tools = createWorkflowTools(host);
	const toolByName = new Map<string, (typeof tools)[number]>(
		tools.map(item => [item.name, item]),
	);
	const invokeTool = async (
		name: string,
		arguments_: Record<string, unknown> = {},
	) => {
		const target = toolByName.get(name);
		assert.ok(target, `Expected tool '${name}' to exist`);
		return String(
			await (
				target as unknown as {
					invoke: (input: Record<string, unknown>) => Promise<unknown>;
				}
			).invoke(arguments_),
		);
	};

	return {store, events, snapshot, tools, invokeTool};
}

void test('createWorkflowTools exposes only the current workflow actions', () => {
	const store = new WorkflowStore('/tmp/unused-timebox-dir');
	const tools = createWorkflowTools({
		store,
		startWorkflow: async () => failure('unused'),
		setAlertsEnabled: enabled => ({
			workflow: '',
			remainingSeconds: 0,
			muted: !enabled,
			running: false,
		}),
		stopWorkflow: () => failure('unused'),
		getTimerSnapshot: () => ({
			workflow: '',
			remainingSeconds: 0,
			muted: false,
			running: false,
		}),
	});

	assert.deepEqual(tools.map(item => item.name).toSorted(), [
		'create_workflow',
		'delete_workflow',
		'get_workflow_status',
		'run_workflow',
		'set_timer_alerts',
		'set_workflow_run_status',
		'show_workflow',
		'stop_workflow',
	]);
});

void test('workflow CRUD and status tools persist changes and emit events', async () => {
	await withTemporaryDirectory(async directory => {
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

		const statusBefore = JSON.parse(
			await invokeTool('get_workflow_status'),
		) as {
			workflows: Workflow[];
			runToday: string[];
			notRunYet: string[];
		};
		assert.equal(statusBefore.workflows.length, 1);
		assert.deepEqual(statusBefore.notRunYet, ['deep-work']);
		assert.deepEqual(statusBefore.runToday, []);

		const shownOne = JSON.parse(
			await invokeTool('show_workflow', {name: 'deep-work'}),
		) as Workflow;
		assert.equal(shownOne.duration_minutes, 30);

		const shownAll = JSON.parse(await invokeTool('show_workflow', {})) as {
			runToday: Workflow[];
			notRunYet: Workflow[];
		};
		assert.equal(shownAll.runToday.length, 0);
		assert.equal(shownAll.notRunYet.length, 1);
		assert.equal(shownAll.notRunYet[0]?.name, 'deep-work');

		await invokeTool('set_workflow_run_status', {
			name: 'deep work',
			isRun: true,
		});
		const statusAfter = JSON.parse(await invokeTool('get_workflow_status')) as {
			runToday: string[];
			notRunYet: string[];
		};
		assert.deepEqual(statusAfter.runToday, ['deep-work']);
		assert.deepEqual(statusAfter.notRunYet, []);

		await invokeTool('delete_workflow', {name: 'Deep Work'});
		assert.deepEqual(expectValue(await store.listNames()), []);

		assert.deepEqual(
			events.map(event => event.type),
			['created', 'run_status_changed', 'deleted'],
		);
	});
});

void test('workflow runtime tools mark completion on start, toggle alerts, and stop', async () => {
	await withTemporaryDirectory(async directory => {
		const {store, events, snapshot, invokeTool} = createTestHost(directory);
		await store.create(workflowInput('Morning'));

		const stoppedWhenIdle = await invokeTool('stop_workflow');
		assert.match(stoppedWhenIdle, /no workflow is running/iv);

		const started = JSON.parse(
			await invokeTool('run_workflow', {name: 'Morning'}),
		) as {activeTimer: TimerSnapshot};
		assert.equal(started.activeTimer.running, true);
		assert.equal(started.activeTimer.workflow, 'morning');
		assert.equal(snapshot.remainingSeconds, 1500);
		assert.equal(expectValue(await store.read('morning')).is_run, true);

		const alertsOff = JSON.parse(
			await invokeTool('set_timer_alerts', {enabled: false}),
		) as {activeTimer: TimerSnapshot};
		assert.equal(alertsOff.activeTimer.muted, true);

		const alertsOn = JSON.parse(
			await invokeTool('set_timer_alerts', {enabled: true}),
		) as {activeTimer: TimerSnapshot};
		assert.equal(alertsOn.activeTimer.muted, false);

		const stopped = JSON.parse(await invokeTool('stop_workflow')) as {
			activeTimer: TimerSnapshot;
		};
		assert.equal(stopped.activeTimer.running, false);

		assert.deepEqual(
			events.map(event => event.type),
			['started', 'alerts_changed', 'alerts_changed', 'stopped'],
		);
	});
});

void test('tools return readable errors for invalid names or missing workflows without throwing', async () => {
	await withTemporaryDirectory(async directory => {
		const {events, invokeTool} = createTestHost(directory);

		const badName = await invokeTool('show_workflow', {name: 'bad!name'});
		assert.match(badName, /invalid workflow name/iv);

		const missing = await invokeTool('delete_workflow', {
			name: 'does-not-exist',
		});
		assert.match(missing, /not found/iv);

		assert.equal(events.length, 0);
	});
});
