import assert from 'node:assert/strict';
import test from 'node:test';
import {normalize, validateWorkflowInput} from '../workflow.js';
import {parseSpaceDelimitedList} from '../workflow-input.js';

test('normalize lowercases names, replaces spaces with hyphens, and accepts digits', () => {
	assert.deepEqual(normalize(' Deep Focus 2 '), {ok: true, value: 'deep-focus-2'});
});

test('normalize rejects special characters and malformed hyphen placement', () => {
	for (const invalid of ['deep_focus', 'deep.focus', '-deep', 'deep-', 'deep--focus']) {
		assert.equal(normalize(invalid).ok, false);
	}
});

test('workflow input accepts empty optional lists', () => {
	assert.deepEqual(validateWorkflowInput({
		name: 'Quick Break',
		durationMinutes: 5,
		apps: [],
		webUrls: [],
		files: [],
	}), {ok: true, value: {
		name: 'quick-break',
		durationMinutes: 5,
		apps: [],
		webUrls: [],
		files: [],
	}});
	assert.deepEqual(parseSpaceDelimitedList(''), {ok: true, value: []});
});
