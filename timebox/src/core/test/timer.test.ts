import assert from 'node:assert/strict';
import test from 'node:test';
import {WorkflowClock} from '../workflow-runner.js';
// eslint-disable-next-line node-test/no-import-test-files
import {workflow} from './helpers.js';

void test('workflow clock suppresses a muted alert and announces the next threshold after unmuting', async () => {
	let now = 0;
	let ticks = 0;
	const announcements: string[] = [];
	const timer = new WorkflowClock(
		message => {
			announcements.push(message);
		},
		2,
		() => now,
		() => {
			ticks += 1;
		},
	);
	// eslint-disable-next-line @typescript-eslint/naming-convention
	const waiting = timer.wait(workflow({duration_minutes: 6}));
	timer.setMuted(true);
	now = 60_000;
	await delay(8);
	assert.deepEqual(announcements, []);
	assert.ok(ticks > 0);
	timer.setMuted(false);
	now = 300_000;
	await delay(8);
	assert.deepEqual(announcements, ['1 minute left for deep-work.']);
	now = 360_000;
	const finished = await waiting;
	assert.equal(finished.ok, true);
	assert.equal(timer.getSnapshot().running, false);
});

void test('workflow clock announces only the lowest crossed threshold on a delayed tick', async () => {
	let now = 0;
	const announcements: string[] = [];
	const timer = new WorkflowClock(
		message => {
			announcements.push(message);
		},
		2,
		() => now,
	);
	// eslint-disable-next-line @typescript-eslint/naming-convention
	const waiting = timer.wait(workflow({duration_minutes: 6}));
	now = 305_000;
	await delay(8);
	assert.deepEqual(announcements, ['1 minute left for deep-work.']);
	now = 360_000;
	const finished = await waiting;
	assert.equal(finished.ok, true);
});

void test('workflow clock validates stop command', async () => {
	const timer = new WorkflowClock();
	assert.equal(timer.stop().ok, false);
	const waiting = timer.wait(workflow());
	assert.equal(timer.getSnapshot().remainingSeconds, 1500);
	assert.equal(timer.stop().ok, true);
	const stopped = await waiting;
	assert.equal(stopped.ok, false);
	assert.equal(timer.getSnapshot().running, false);
});

async function delay(milliseconds: number): Promise<void> {
	return new Promise(resolve => {
		setTimeout(resolve, milliseconds);
	});
}
