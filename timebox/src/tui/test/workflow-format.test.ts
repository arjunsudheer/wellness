import assert from 'node:assert/strict';
import test from 'node:test';
import {
	formatStatus,
	formatWorkflow,
	formatWorkflowList,
} from '../workflow-format.js';
import {workflow} from '../../core/test/helpers.js';

test('formatWorkflow includes completion status and comma-separated items', () => {
	assert.equal(
		formatWorkflow(
			workflow({
				is_run: true,
				apps: ['Calculator', 'Editor'],
				web_urls: ['https://one.example', 'https://two.example'],
				files: ['/tmp/one.md', '/tmp/two.md'],
			}),
		),
		[
			'deep-work',
			'Status: complete',
			'Time limit: 25 minutes',
			'Apps: Calculator, Editor',
			'Web URLs: https://one.example, https://two.example',
			'Files: /tmp/one.md, /tmp/two.md',
		].join('\n'),
	);
});

test('formatWorkflow marks incomplete status and empty optional lists clearly', () => {
	assert.equal(
		formatWorkflow(workflow()),
		[
			'deep-work',
			'Status: not run',
			'Time limit: 25 minutes',
			'Apps: (none)',
			'Web URLs: (none)',
			'Files: (none)',
		].join('\n'),
	);
});

test('formatStatus groups workflows by whether they have been run today', () => {
	assert.equal(
		formatStatus([
			workflow({name: 'morning', is_run: true}),
			workflow({name: 'deep-work', is_run: false}),
		]),
		['Run today:', '- morning', '', 'Not run yet:', '- deep-work'].join('\n'),
	);
	assert.equal(formatStatus([workflow({name: 'deep-work', is_run: false})]), [
		'Run today:',
		'(none)',
		'',
		'Not run yet:',
		'- deep-work',
	].join('\n'));
});

test('formatWorkflowList includes full details grouped by completion status', () => {
	const formatted = formatWorkflowList([
		workflow({name: 'morning', is_run: true, duration_minutes: 15}),
		workflow({name: 'deep-work', is_run: false, duration_minutes: 45}),
	]);
	assert.match(
		formatted,
		/Run today:\nmorning\nStatus: complete\nTime limit: 15 minutes/,
	);
	assert.match(
		formatted,
		/Not run yet:\ndeep-work\nStatus: not run\nTime limit: 45 minutes/,
	);
});
