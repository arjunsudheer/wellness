import assert from 'node:assert/strict';
import test from 'node:test';
import {runWorkflow, SystemActionExecutor} from '../workflow-runner.js';
import {failure, success} from '../result.js';
import {workflow} from './helpers.js';

test('run opens apps, URLs, and files before starting the timer', async () => {
	const events: string[] = [];
	const result = await runWorkflow(workflow({
		apps: ['Editor'],
		web_urls: ['https://example.com'],
		files: ['/tmp/notes.md'],
	}), async action => {events.push(action.type); return success(undefined);}, async current => {
		events.push(`wait:${current.name}`);
		return success(undefined);
	});
	assert.equal(result.ok, true);
	assert.deepEqual(events, ['open_app', 'open_url', 'open_file', 'wait:deep-work']);
});

test('run still starts the timer when all optional item lists are empty', async () => {
	let waited = false;
	const result = await runWorkflow(workflow(), async () => {
		assert.fail('no actions expected');
		return success(undefined);
	}, async () => {
		waited = true;
		return success(undefined);
	});
	assert.equal(result.ok, true);
	assert.equal(waited, true);
});

test('system action executor maps actions to the current platform commands', () => {
	assert.deepEqual(new SystemActionExecutor('darwin').commandForAction({type: 'open_app', app: 'Notes'}), ['open', ['-a', 'Notes']]);
	assert.deepEqual(new SystemActionExecutor('win32').commandForAction({type: 'open_url', url: 'https://example.com'}), ['explorer.exe', ['https://example.com']]);
	assert.deepEqual(new SystemActionExecutor('linux').commandForAction({type: 'open_file', path: '/tmp/notes.md'}), ['xdg-open', ['/tmp/notes.md']]);
});

test('run stops at the first action error and does not start the timer', async () => {
	const events: string[] = [];
	const result = await runWorkflow(workflow({apps: ['Editor'], web_urls: ['https://example.com'], files: ['/tmp/file']}), async action => {
			events.push(action.type);
			return action.type === 'open_url' ? failure('Could not open URL.') : success(undefined);
	}, async () => {
			events.push('timer');
			return success(undefined);
	});
	assert.deepEqual(result, {ok: false, message: 'Could not open URL.'});
	assert.deepEqual(events, ['open_app', 'open_url']);
});
