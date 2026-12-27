import assert from 'node:assert/strict';
import test from 'node:test';
import {failure, success} from '../result.js';
import {
	speakMessage,
	speechCommandsForMessage,
	WorkflowClock,
} from '../workflow-runner.js';
// eslint-disable-next-line node-test/no-import-test-files
import {workflow} from './helpers.js';

void test('workflow clock always sends terminal messages and speaks only when alerts are enabled', async () => {
	let now = 0;
	let ticks = 0;
	const announcements: string[] = [];
	const spoken: string[] = [];
	const timer = new WorkflowClock({
		onAnnouncement(message) {
			announcements.push(message);
		},
		tickMilliseconds: 2,
		now: () => now,
		onTick() {
			ticks += 1;
		},
		speak(message) {
			spoken.push(message);
		},
	});
	// eslint-disable-next-line @typescript-eslint/naming-convention
	const waiting = timer.wait(workflow({duration_minutes: 6}));
	timer.setAlertsEnabled(false);
	now = 60_000;
	await delay(8);
	assert.deepEqual(announcements, ['5 minutes left for deep-work.']);
	assert.deepEqual(spoken, []);
	assert.equal(timer.getSnapshot().alertsEnabled, false);
	assert.ok(ticks > 0);
	timer.setAlertsEnabled(true);
	now = 300_000;
	await delay(8);
	assert.deepEqual(announcements, [
		'5 minutes left for deep-work.',
		'1 minute left for deep-work.',
	]);
	assert.deepEqual(spoken, ['1 minute left for deep-work.']);
	now = 360_000;
	const finished = await waiting;
	assert.equal(finished.ok, true);
	assert.deepEqual(spoken, [
		'1 minute left for deep-work.',
		'Timer finished for deep-work.',
	]);
	assert.equal(timer.getSnapshot().running, false);
});

void test('workflow clock does not repeat a threshold when the clock drifts backward', async () => {
	let now = 0;
	const announcements: string[] = [];
	const spoken: string[] = [];
	const timer = new WorkflowClock({
		onAnnouncement(message) {
			announcements.push(message);
		},
		tickMilliseconds: 2,
		now: () => now,
		speak(message) {
			spoken.push(message);
		},
	});
	// eslint-disable-next-line @typescript-eslint/naming-convention
	const waiting = timer.wait(workflow({duration_minutes: 6}));
	now = 60_000;
	await delay(8);
	now = 59_500;
	await delay(8);
	now = 60_500;
	await delay(8);
	assert.deepEqual(announcements, ['5 minutes left for deep-work.']);
	assert.deepEqual(spoken, ['5 minutes left for deep-work.']);
	now = 360_000;
	const finished = await waiting;
	assert.equal(finished.ok, true);
	assert.deepEqual(spoken, [
		'5 minutes left for deep-work.',
		'Timer finished for deep-work.',
	]);
});

void test('workflow clock announces only the lowest crossed threshold on a delayed tick', async () => {
	let now = 0;
	const announcements: string[] = [];
	const spoken: string[] = [];
	const timer = new WorkflowClock({
		onAnnouncement(message) {
			announcements.push(message);
		},
		tickMilliseconds: 2,
		now: () => now,
		speak(message) {
			spoken.push(message);
		},
	});
	// eslint-disable-next-line @typescript-eslint/naming-convention
	const waiting = timer.wait(workflow({duration_minutes: 6}));
	now = 305_000;
	await delay(8);
	assert.deepEqual(announcements, ['1 minute left for deep-work.']);
	assert.deepEqual(spoken, ['1 minute left for deep-work.']);
	// Ensure a backward jump above 5 minutes does not later replay the skipped 5-minute alert.
	now = 59_500;
	await delay(8);
	now = 60_500;
	await delay(8);
	assert.deepEqual(announcements, ['1 minute left for deep-work.']);
	assert.deepEqual(spoken, ['1 minute left for deep-work.']);
	now = 360_000;
	const finished = await waiting;
	assert.equal(finished.ok, true);
});

void test('workflow clock validates stop command without speaking completion', async () => {
	const spoken: string[] = [];
	const timer = new WorkflowClock({
		speak(message) {
			spoken.push(message);
		},
	});
	assert.equal(timer.stop().ok, false);
	const waiting = timer.wait(workflow());
	assert.equal(timer.getSnapshot().remainingSeconds, 1500);
	assert.equal(timer.stop().ok, true);
	const stopped = await waiting;
	assert.equal(stopped.ok, false);
	assert.equal(timer.getSnapshot().running, false);
	assert.deepEqual(spoken, []);
});

void test('speechCommandsForMessage maps platforms and escapes PowerShell quotes', () => {
	assert.deepEqual(speechCommandsForMessage('5 minutes left.', 'darwin'), [
		['say', ['5 minutes left.']],
	]);
	assert.deepEqual(speechCommandsForMessage("Bob's timer", 'linux', true), [
		[
			'powershell.exe',
			[
				'-NoProfile',
				'-NonInteractive',
				'-Command',
				"Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).Speak('Bob''s timer')",
			],
		],
	]);
	assert.deepEqual(speechCommandsForMessage('Timer done.', 'linux', false), [
		['spd-say', ['Timer done.']],
		['espeak-ng', ['Timer done.']],
		['espeak', ['Timer done.']],
	]);
});

void test('speakMessage falls back to the next Linux speech binary when earlier ones fail', async () => {
	const attempted: string[] = [];
	const result = await speakMessage(
		'1 minute left.',
		'linux',
		false,
		async command => {
			attempted.push(command);
			return command === 'espeak-ng'
				? success(undefined)
				: failure(`${command} not found`);
		},
	);
	assert.equal(result.ok, true);
	assert.deepEqual(attempted, ['spd-say', 'espeak-ng']);
});

async function delay(milliseconds: number): Promise<void> {
	return new Promise(resolve => {
		setTimeout(resolve, milliseconds);
	});
}
