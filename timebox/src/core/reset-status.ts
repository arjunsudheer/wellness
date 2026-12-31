import process from 'node:process';
import {createFileLogger} from './logger.js';
import {defaultWorkflowsDirectory, WorkflowStore} from './workflow-store.js';

const logger = createFileLogger();
const directory = defaultWorkflowsDirectory();
const store = new WorkflowStore(directory, undefined, logger);
logger.info('reset_status.start', {directory});
const result = await store.setRunStatus(false);
if (result.ok) {
	logger.info('reset_status.complete', {
		updatedCount: result.value,
	});
} else {
	logger.error('reset_status.failed', {error: result.message});
	console.error(result.message);
	process.exitCode = 1;
}

await logger.flush();
