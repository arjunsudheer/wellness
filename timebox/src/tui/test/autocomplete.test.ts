import assert from 'node:assert/strict';
import test from 'node:test';
import {
	completeCommand,
	completeWorkflow,
	longestCommonPrefix,
	parseCompletionTarget,
} from '../autocomplete.js';

void test('longestCommonPrefix returns the shared leading substring', () => {
	assert.equal(longestCommonPrefix([]), '');
	assert.equal(longestCommonPrefix(['solo']), 'solo');
	assert.equal(longestCommonPrefix(['deep-work', 'deep-read']), 'deep-');
	assert.equal(longestCommonPrefix(['alpha', 'beta']), '');
	assert.equal(longestCommonPrefix(['show', 'stop']), 's');
});

void test('parseCompletionTarget classifies commands, workflow args, and no-ops', () => {
	assert.deepEqual(parseCompletionTarget('', false), {kind: 'none'});
	assert.deepEqual(parseCompletionTarget('run', false), {kind: 'none'});
	assert.deepEqual(parseCompletionTarget('/', false), {
		kind: 'command',
		rawPrefix: '',
		prefix: '',
	});
	assert.deepEqual(parseCompletionTarget('/SH', false), {
		kind: 'command',
		rawPrefix: 'SH',
		prefix: 'sh',
	});
	assert.deepEqual(parseCompletionTarget('/run ', false), {
		kind: 'workflow',
		command: 'run',
		rawPrefix: '',
		prefix: '',
	});
	assert.deepEqual(parseCompletionTarget('/RUN my   w', false), {
		kind: 'workflow',
		command: 'run',
		rawPrefix: 'my   w',
		prefix: 'my-w',
	});
	assert.deepEqual(parseCompletionTarget('/show deep', false), {
		kind: 'workflow',
		command: 'show',
		rawPrefix: 'deep',
		prefix: 'deep',
	});
	assert.deepEqual(parseCompletionTarget('/delete deep', false), {
		kind: 'workflow',
		command: 'delete',
		rawPrefix: 'deep',
		prefix: 'deep',
	});
	assert.deepEqual(parseCompletionTarget('/alerts o', false), {kind: 'none'});
	assert.deepEqual(parseCompletionTarget('/help foo', false), {kind: 'none'});
	assert.deepEqual(parseCompletionTarget('/stop foo', false), {kind: 'none'});
	assert.deepEqual(parseCompletionTarget('/ca', true), {
		kind: 'command',
		rawPrefix: 'ca',
		prefix: 'ca',
	});
	assert.deepEqual(parseCompletionTarget('/run st', true), {kind: 'none'});
});

void test('completeCommand handles unique, ambiguous LCP, unknown, and create-mode commands', () => {
	assert.deepEqual(completeCommand('ru', 'ru', false), {
		kind: 'match',
		value: '/run ',
	});
	assert.deepEqual(completeCommand('al', 'al', false), {
		kind: 'match',
		value: '/alerts ',
	});
	assert.deepEqual(completeCommand('SH', 'sh', false), {
		kind: 'match',
		value: '/show ',
	});
	assert.deepEqual(completeCommand('de', 'de', false), {
		kind: 'match',
		value: '/delete ',
	});
	assert.deepEqual(completeCommand('h', 'h', false), {
		kind: 'match',
		value: '/help',
	});
	assert.deepEqual(completeCommand('c', 'c', false), {
		kind: 'match',
		value: '/create',
	});
	assert.deepEqual(completeCommand('q', 'q', false), {
		kind: 'match',
		value: '/quit',
	});
	assert.deepEqual(completeCommand('s', 's', false), {
		kind: 'match',
		value: '/s',
	});
	assert.deepEqual(completeCommand('', '', false), {
		kind: 'match',
		value: '/',
	});
	assert.deepEqual(completeCommand('bogus', 'bogus', false), {
		kind: 'unknown',
		message: 'Unknown command: /bogus',
	});
	assert.deepEqual(completeCommand('ca', 'ca', true), {
		kind: 'match',
		value: '/cancel',
	});
	assert.deepEqual(completeCommand('sh', 'sh', true), {
		kind: 'unknown',
		message: 'Unknown command: /sh',
	});
});

void test('completeWorkflow handles unique, LCP, empty store, and unknown workflow names', () => {
	assert.deepEqual(completeWorkflow('run', '', '', []), {
		kind: 'unknown',
		message: 'No workflows found',
	});
	assert.deepEqual(completeWorkflow('run', 's', 's', ['study', 'workout']), {
		kind: 'match',
		value: '/run study',
	});
	assert.deepEqual(
		completeWorkflow('run', 'd', 'd', ['deep-work', 'deep-read', 'homework']),
		{
			kind: 'match',
			value: '/run deep-',
		},
	);
	assert.deepEqual(
		completeWorkflow('show', 'deep w', 'deep-w', ['deep-work', 'deep-read']),
		{
			kind: 'match',
			value: '/show deep-work',
		},
	);
	assert.deepEqual(
		completeWorkflow('delete', '', '', ['daily-focus', 'daily-review']),
		{
			kind: 'match',
			value: '/delete daily-',
		},
	);
	assert.deepEqual(completeWorkflow('run', '', '', ['alpha', 'beta']), {
		kind: 'match',
		value: '/run ',
	});
	assert.deepEqual(
		completeWorkflow('run', 'missing', 'missing', ['alpha', 'beta']),
		{
			kind: 'unknown',
			message: 'Unknown workflow: missing',
		},
	);
});
