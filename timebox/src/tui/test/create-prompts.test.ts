import assert from 'node:assert/strict';
import test from 'node:test';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {expectValue} from '../../core/test/helpers.js';
import {
	applyCreatePromptAnswer,
	createInitialCreateSession,
	createSessionToInput,
} from '../create-prompts.js';

void test('create prompt parses each answer once and builds WorkflowInput', () => {
	let session = createInitialCreateSession();
	session = expectValue(applyCreatePromptAnswer(session, 'Deep Work'));
	session = {...session, index: 1};
	session = expectValue(applyCreatePromptAnswer(session, '25'));
	session = {...session, index: 2};
	session = expectValue(applyCreatePromptAnswer(session, 'Notes Terminal'));
	session = {...session, index: 3};
	session = expectValue(
		applyCreatePromptAnswer(session, 'https://example.com'),
	);
	session = {...session, index: 4};
	session = expectValue(
		applyCreatePromptAnswer(session, '/tmp/a.md "/My Files/b.md"'),
	);

	assert.deepEqual(expectValue(createSessionToInput(session)), {
		name: 'deep-work',
		durationMinutes: 25,
		apps: ['Notes', 'Terminal'],
		webUrls: ['https://example.com'],
		files: ['/tmp/a.md', '/My Files/b.md'],
	});
});

void test('create prompt rejects invalid name, duration, and unclosed quotes', () => {
	const initial = createInitialCreateSession();
	assert.equal(applyCreatePromptAnswer(initial, 'bad!').ok, false);
	assert.equal(applyCreatePromptAnswer({...initial, index: 1}, '0').ok, false);
	assert.equal(
		applyCreatePromptAnswer({...initial, index: 4}, '"unclosed').ok,
		false,
	);
});
