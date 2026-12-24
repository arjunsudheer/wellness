import {homedir} from 'node:os';
import path from 'node:path';
import {WorkflowStore} from './workflow-store.js';

const directory = process.env['TIMEBOX_DATA_DIR'] ?? path.join(homedir(), '.timebox', 'workflows');
const store = new WorkflowStore(directory);
const result = await store.resetAllRunStatus();
if (!result.ok) {
	console.error(result.message);
	process.exitCode = 1;
}
