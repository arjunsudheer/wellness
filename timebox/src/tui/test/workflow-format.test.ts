import assert from 'node:assert/strict';
import test from 'node:test';
import {
	formatStatus,
	formatWorkflow,
	formatWorkflowList,
} from '../workflow-format.js';
// eslint-disable-next-line node-test/no-import-test-files
import {workflow} from '../../core/test/helpers.js';

void test('formatWorkflow includes completion status and comma-separated items', () => {
	assert.equal(
		formatWorkflow(
			workflow({
				/* eslint-disable @typescript-eslint/naming-convention -- persisted workflow schema keys */
				is_run: true,
				apps: ['Calculator', 'Editor'],
				web_urls: ['https://one.example', 'https://two.example'],
				files: ['/tmp/one.md', '/tmp/two.md'],
				/* eslint-enable @typescript-eslint/naming-convention */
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

void test('formatWorkflow marks incomplete status and empty optional lists clearly', () => {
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

void test('formatStatus groups workflows by whether they have been run today', () => {
	assert.equal(
		formatStatus([
			// eslint-disable-next-line @typescript-eslint/naming-convention
			workflow({name: 'morning', is_run: true}),
			// eslint-disable-next-line @typescript-eslint/naming-convention
			workflow({name: 'deep-work', is_run: false}),
		]),
		['Run today:', '- morning', '', 'Not run yet:', '- deep-work'].join('\n'),
	);
	assert.equal(
		// eslint-disable-next-line @typescript-eslint/naming-convention
		formatStatus([workflow({name: 'deep-work', is_run: false})]),
		['Run today:', '(none)', '', 'Not run yet:', '- deep-work'].join('\n'),
	);
});

void test('formatWorkflowList includes full details grouped by completion status', () => {
	const formatted = formatWorkflowList([
		/* eslint-disable @typescript-eslint/naming-convention -- persisted workflow schema keys */
		workflow({name: 'morning', is_run: true, duration_minutes: 15}),
		workflow({name: 'deep-work', is_run: false, duration_minutes: 45}),
		/* eslint-enable @typescript-eslint/naming-convention */
	]);
	assert.match(
		formatted,
		/Run today:\nmorning\nStatus: complete\nTime limit: 15 minutes/v,
	);
	assert.match(
		formatted,
		/Not run yet:\ndeep-work\nStatus: not run\nTime limit: 45 minutes/v,
	);
});
