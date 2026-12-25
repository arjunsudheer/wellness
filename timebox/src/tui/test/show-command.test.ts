import assert from 'node:assert/strict';
import test from 'node:test';
import {formatWorkflow} from '../workflow-format.js';

const workflow = {
	schema_version: 1 as const,
	name: 'deep-work',
	duration_minutes: 25,
	apps: [] as string[],
	web_urls: [] as string[],
	files: [] as string[],
	is_run: false,
};

test('formatWorkflow includes completion status and comma-separated items', () => {
	assert.equal(formatWorkflow({...workflow,
		is_run: true,
		apps: ['Calculator', 'Editor'],
		web_urls: ['https://one.example', 'https://two.example'],
		files: ['/tmp/one.md', '/tmp/two.md'],
	}), [
		'deep-work',
		'Status: complete',
		'Time limit: 25 minutes',
		'Apps: Calculator, Editor',
		'Web URLs: https://one.example, https://two.example',
		'Files: /tmp/one.md, /tmp/two.md',
	].join('\n'));
});

test('formatWorkflow marks incomplete status and empty optional lists clearly', () => {
	assert.equal(formatWorkflow(workflow), [
		'deep-work',
		'Status: not run',
		'Time limit: 25 minutes',
		'Apps: (none)',
		'Web URLs: (none)',
		'Files: (none)',
	].join('\n'));
});
