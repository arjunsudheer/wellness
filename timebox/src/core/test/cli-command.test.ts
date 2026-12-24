import assert from 'node:assert/strict';
import test from 'node:test';
import {run} from '../cli.js';

test('CLI command validation returns usage text instead of throwing', async () => {
	assert.deepEqual(await run(['show']), {
		ok: false,
		message: 'Usage: timebox show <workflow-name>',
	});
});

test('CLI reports unknown commands as a result instead of throwing', async () => {
	assert.deepEqual(await run(['not-a-command']), {
		ok: false,
		message: "Unknown command 'not-a-command'. Run 'timebox help' for usage.",
	});
});
