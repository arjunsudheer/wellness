import assert from 'node:assert/strict';
import test from 'node:test';
import {validatePromptAnswer} from '../workflow-prompts.js';

test('edit prompts begin with time and do not contain a rename step', () => {
	assert.deepEqual(validatePromptAnswer('edit', 0, '45'), {ok: true, value: '45'});
	assert.equal(validatePromptAnswer('edit', 0, '').ok, false);
	assert.deepEqual(validatePromptAnswer('edit', 1, ''), {ok: true, value: ''});
	assert.equal(validatePromptAnswer('edit', 4, 'unused').ok, false);
});
