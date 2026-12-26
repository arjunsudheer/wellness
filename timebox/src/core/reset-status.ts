import process from 'node:process';
import {defaultWorkflowsDirectory, WorkflowStore} from './workflow-store.js';

const store = new WorkflowStore(defaultWorkflowsDirectory());
const result = await store.resetAllRunStatus();
if (!result.ok) {
	console.error(result.message);
	process.exitCode = 1;
}
