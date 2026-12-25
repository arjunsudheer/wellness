import assert from 'node:assert/strict';
import test from 'node:test';
import {validateCreatePromptAnswer} from '../workflow-prompts.js';

test('create prompt normalizes a valid name and rejects invalid punctuation immediately', () => {
	assert.deepEqual(validateCreatePromptAnswer(0, 'Quick Focus 3'), {ok: true, value: 'quick-focus-3'});
	assert.equal(validateCreatePromptAnswer(0, 'Quick_Focus').ok, false);
});

test('create prompt validates time and accepts optional empty lists', () => {
	assert.equal(validateCreatePromptAnswer(1, '0').ok, false);
	assert.deepEqual(validateCreatePromptAnswer(1, '20'), {ok: true, value: '20'});
	assert.deepEqual(validateCreatePromptAnswer(2, ''), {ok: true, value: ''});
	assert.deepEqual(validateCreatePromptAnswer(4, '"/tmp/my notes.md"'), {ok: true, value: '"/tmp/my notes.md"'});
	assert.equal(validateCreatePromptAnswer(4, '"unfinished').ok, false);
});
