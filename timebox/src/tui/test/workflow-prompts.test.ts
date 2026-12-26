import assert from 'node:assert/strict';
import test from 'node:test';
import {
	applyCreatePromptAnswer,
	createInitialCreateSession,
	createSessionToInput,
} from '../workflow-prompts.js';

void test('create prompt parses each answer once and builds WorkflowInput', () => {
	let session = createInitialCreateSession();

	const nameResult = applyCreatePromptAnswer(session, 'Quick Focus 3');
	assert.equal(nameResult.ok, true);
	if (!nameResult.ok) {
		return;
	}

	assert.equal(nameResult.value.name, 'quick-focus-3');
	session = {...nameResult.value, index: 1};

	const timeResult = applyCreatePromptAnswer(session, '20');
	assert.equal(timeResult.ok, true);
	if (!timeResult.ok) {
		return;
	}

	assert.equal(timeResult.value.durationMinutes, 20);
	session = {...timeResult.value, index: 2};

	const appsResult = applyCreatePromptAnswer(session, '');
	assert.equal(appsResult.ok, true);
	if (!appsResult.ok) {
		return;
	}

	session = {...appsResult.value, index: 3};

	const urlsResult = applyCreatePromptAnswer(session, 'https://example.com');
	assert.equal(urlsResult.ok, true);
	if (!urlsResult.ok) {
		return;
	}

	session = {...urlsResult.value, index: 4};

	const filesResult = applyCreatePromptAnswer(session, '"/tmp/my notes.md"');
	assert.equal(filesResult.ok, true);
	if (!filesResult.ok) {
		return;
	}

	assert.deepEqual(createSessionToInput(filesResult.value), {
		ok: true,
		value: {
			name: 'quick-focus-3',
			durationMinutes: 20,
			apps: [],
			webUrls: ['https://example.com'],
			files: ['/tmp/my notes.md'],
		},
	});
});

void test('create prompt rejects invalid name, duration, and unclosed quotes', () => {
	const initial = createInitialCreateSession();
	assert.equal(applyCreatePromptAnswer(initial, 'Quick_Focus').ok, false);
	assert.equal(applyCreatePromptAnswer({...initial, index: 1}, '0').ok, false);
	assert.equal(
		applyCreatePromptAnswer({...initial, index: 4}, '"unfinished').ok,
		false,
	);
	assert.equal(createSessionToInput(initial).ok, false);
});
