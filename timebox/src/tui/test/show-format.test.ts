import assert from 'node:assert/strict';
import test from 'node:test';
// eslint-disable-next-line node-test/no-import-test-files -- Shared test helper module.
import {workflow} from '../../core/test/helpers.js';
import {
	formatStatus,
	formatWorkflow,
	formatWorkflowList,
} from '../show-format.js';

void test('formatWorkflow includes completion status and comma-separated items', () => {
	const formatted = formatWorkflow(
		workflow({
			name: 'deep-work',
			/* eslint-disable @typescript-eslint/naming-convention -- Persisted workflow JSON schema keys. */
			duration_minutes: 30,
			apps: ['Notes'],
			web_urls: ['https://example.com'],
			files: ['/tmp/doc.md'],
			is_run: true,
			/* eslint-enable @typescript-eslint/naming-convention */
		}),
	);
	assert.match(formatted, /Status: complete/v);
	assert.match(formatted, /Time limit: 30 minutes/v);
	assert.match(formatted, /Apps: Notes/v);
});

void test('formatStatus and formatWorkflowList group workflows by run status', () => {
	const workflows = [
		/* eslint-disable @typescript-eslint/naming-convention -- Persisted workflow JSON schema keys. */
		workflow({name: 'alpha', is_run: true}),
		workflow({name: 'beta', is_run: false}),
		/* eslint-enable @typescript-eslint/naming-convention */
	];
	const status = formatStatus(workflows);
	assert.match(status, /Run today:\n- alpha\n\nNot run yet:\n- beta/v);

	const list = formatWorkflowList(workflows);
	assert.match(list, /Run today:/v);
	assert.match(list, /Not run yet:/v);
	assert.match(list, /Status: complete/v);
	assert.match(list, /Status: not run/v);
});
