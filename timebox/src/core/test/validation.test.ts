import assert from 'node:assert/strict';
import test from 'node:test';
import {
	normalize,
	validateWorkflow,
	validateWorkflowInput,
} from '../workflow.js';
import {parseSpaceDelimitedList} from '../workflow-input.js';

void test('normalize lowercases names, replaces spaces with hyphens, and accepts digits', () => {
	assert.deepEqual(normalize(' Deep Focus 2 '), {
		ok: true,
		value: 'deep-focus-2',
	});
});

void test('normalize rejects special characters and malformed hyphen placement', () => {
	const invalidNames = [
		'deep_focus',
		'deep.focus',
		'-deep',
		'deep-',
		'deep--focus',
	];
	assert.deepEqual(
		invalidNames.map(invalid => normalize(invalid).ok),
		invalidNames.map(() => false),
	);
});

void test('workflow input accepts empty optional lists and rejects unknown fields and bad items', () => {
	assert.deepEqual(
		validateWorkflowInput({
			name: 'Quick Break',
			durationMinutes: 5,
			apps: [],
			webUrls: [],
			files: [],
		}),
		{
			ok: true,
			value: {
				name: 'quick-break',
				durationMinutes: 5,
				apps: [],
				webUrls: [],
				files: [],
			},
		},
	);
	assert.deepEqual(
		validateWorkflowInput({
			name: 'Break',
			durationMinutes: 5,
			apps: [],
			webUrls: [],
			files: [],
			extra: 1,
		}),
		{ok: false, message: "workflow input contains unsupported field 'extra'."},
	);
	assert.deepEqual(
		validateWorkflowInput({
			name: 'Break',
			durationMinutes: 5,
			apps: ['Editor', '  '],
			webUrls: [],
			files: [],
		}),
		{ok: false, message: 'apps item 2 must be a non-empty string.'},
	);
	assert.deepEqual(validateWorkflowInput('nope'), {
		ok: false,
		message: 'workflow input must be an object.',
	});
});

void test('validateWorkflow validates persisted schema directly', () => {
	/* eslint-disable @typescript-eslint/naming-convention -- Persisted workflow JSON schema keys. */
	const valid = {
		schema_version: 1,
		name: 'deep-work',
		duration_minutes: 25,
		apps: ['Code'],
		web_urls: [],
		files: [],
		is_run: false,
	};
	assert.deepEqual(validateWorkflow(valid), {ok: true, value: valid});
	assert.deepEqual(validateWorkflow({...valid, schema_version: 2}), {
		ok: false,
		message: 'Workflow must use schema_version 1.',
	});
	assert.deepEqual(validateWorkflow({...valid, name: 'Deep Work'}), {
		ok: false,
		message: 'Stored workflow name must already be normalized.',
	});
	assert.deepEqual(validateWorkflow({...valid, is_run: 'yes'}), {
		ok: false,
		message: 'Workflow is_run must be a boolean.',
	});
	/* eslint-enable @typescript-eslint/naming-convention */
	assert.deepEqual(validateWorkflow({...valid, unexpected: true}), {
		ok: false,
		message: "workflow contains unsupported field 'unexpected'.",
	});
});

void test('parseSpaceDelimitedList handles quotes, escapes, and validation errors', () => {
	assert.deepEqual(parseSpaceDelimitedList(''), {ok: true, value: []});
	assert.deepEqual(
		parseSpaceDelimitedList('code "/tmp/my notes.md" "a\\"b\\\\c"'),
		{ok: true, value: ['code', '/tmp/my notes.md', 'a"b\\c']},
	);
	assert.equal(parseSpaceDelimitedList('"unclosed').ok, false);
	assert.equal(parseSpaceDelimitedList('""').ok, false);
	assert.equal(parseSpaceDelimitedList('"   "').ok, false);
});
