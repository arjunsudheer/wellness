import assert from 'node:assert/strict';
import test from 'node:test';
import {createTimeboxCore} from '../../core/index.js';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {withTemporaryDirectory} from '../../core/test/helpers.js';
import {createWorkflowTools, executeWorkflowTool} from '../tools.js';

void test('createWorkflowTools exposes only the 6 tools matching core', async () => {
	await withTemporaryDirectory(async directory => {
		const core = createTimeboxCore(directory, {
			executeAction: async () => ({ok: true, value: undefined}),
			speak() {
				// No-op in tests.
			},
		});
		const tools = createWorkflowTools(core);
		assert.deepEqual(
			tools.map(item => item.name),
			[
				'create_workflow',
				'show_workflow',
				'delete_workflow',
				'run_workflow',
				'set_alerts',
				'stop_workflow',
			],
		);
	});
});

void test('tools persist workflows, enforce running-state blocks, allow alerts anytime, and never throw', async () => {
	await withTemporaryDirectory(async directory => {
		const core = createTimeboxCore(directory, {
			executeAction: async () => ({ok: true, value: undefined}),
			speak() {
				// No-op in tests.
			},
		});
		const tools = createWorkflowTools(core);

		const created = await executeWorkflowTool(tools, 'create_workflow', {
			name: 'Deep Work',
			durationMinutes: 30,
			apps: ['notes'],
		});
		assert.equal(created.ok, true);

		const shown = await executeWorkflowTool(tools, 'show_workflow', {});
		assert.equal(shown.ok, true);
		assert.match(shown.ok ? shown.value : '', /deep-work/v);

		// Alerts work while idle.
		const mutedIdle = await executeWorkflowTool(tools, 'set_alerts', {
			enabled: false,
		});
		assert.equal(mutedIdle.ok, true);
		assert.equal(core.runner.getStatus().alertsEnabled, false);

		// Run workflow.
		const started = await executeWorkflowTool(tools, 'run_workflow', {
			name: 'deep work',
		});
		assert.equal(started.ok, true);
		assert.equal(core.runner.getStatus().running, true);

		// Store tools are blocked while running.
		const blockedDelete = await executeWorkflowTool(tools, 'delete_workflow', {
			name: 'deep-work',
		});
		assert.equal(blockedDelete.ok, true);
		assert.match(
			blockedDelete.ok ? blockedDelete.value : '',
			/while a workflow is running/iv,
		);

		// Show_workflow still returns activeTimer info while running.
		const runningShow = await executeWorkflowTool(tools, 'show_workflow', {});
		assert.equal(runningShow.ok, true);
		assert.match(runningShow.ok ? runningShow.value : '', /"running":true/v);

		// Stop workflow, then delete works again.
		const stopped = await executeWorkflowTool(tools, 'stop_workflow', {});
		assert.equal(stopped.ok, true);
		assert.equal(core.runner.getStatus().running, false);

		const deleted = await executeWorkflowTool(tools, 'delete_workflow', {
			name: 'deep-work',
		});
		assert.equal(deleted.ok, true);
		assert.match(
			deleted.ok ? deleted.value : '',
			/Deleted workflow deep-work/v,
		);

		core.runner.quit();
	});
});
