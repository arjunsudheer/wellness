import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import {SystemStepTimer, WorkflowClock} from '../workflow-runner.js';
import {workflow} from './helpers.js';

test('workflow clock suppresses a muted alert and announces the next threshold after unmuting', async () => {
	let now = 0;
	const announcements: string[] = [];
	const timer = new WorkflowClock(message => announcements.push(message), 2, () => now);
	const waiting = timer.wait(workflow({duration_minutes: 6}));
	timer.mute();
	now = 60_000;
	await delay(8);
	assert.deepEqual(announcements, []);
	timer.unmute();
	now = 300_000;
	await delay(8);
	assert.deepEqual(announcements, ['1 minute left for deep-work.']);
	now = 360_000;
	const finished = await waiting;
	assert.equal(finished.ok, true);
	assert.equal(timer.getSnapshot().running, false);
});

test('workflow clock validates add-time and stop commands', async () => {
	const timer = new WorkflowClock();
	assert.equal(timer.addTime(2).ok, false);
	assert.equal(timer.stop().ok, false);
	const waiting = timer.wait(workflow());
	assert.equal(timer.getSnapshot().remainingSeconds, 1500);
	assert.equal(timer.addTime(0).ok, false);
	assert.equal(timer.addTime(2).ok, true);
	assert.equal(timer.getSnapshot().remainingSeconds, 1620);
	assert.equal(timer.stop().ok, true);
	assert.equal((await waiting).ok, false);
	assert.equal(timer.getSnapshot().running, false);
});

test('system timer accepts terminal commands and returns a stop result', async () => {
	const input = new PassThrough();
	const output = new PassThrough();
	let outputText = '';
	output.on('data', chunk => {outputText += chunk.toString();});
	const timer = new SystemStepTimer(input, output, 10, true);
	const waiting = timer.wait(workflow());
	input.write('add 3\nshow\nquit\n');
	const result = await waiting;
	assert.equal(result.ok, false);
	assert.match(outputText, /Added 3 minutes/);
	assert.match(outputText, /left for deep-work/);
});

function delay(milliseconds: number): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, milliseconds));
}
