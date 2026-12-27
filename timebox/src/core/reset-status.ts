import process from 'node:process';
import {createFileLogger} from './logger.js';
import {defaultWorkflowsDirectory, WorkflowStore} from './workflow-store.js';

const logger = createFileLogger();
const directory = defaultWorkflowsDirectory();
const store = new WorkflowStore(directory, undefined, logger);
logger.info('backend', 'reset_status.start', {directory});
const result = await store.setRunStatus(false);
if (result.ok) {
	logger.info('backend', 'reset_status.complete', {
		updatedCount: result.value,
	});
} else {
	logger.error('backend', 'reset_status.failed', {error: result.message});
	console.error(result.message);
	process.exitCode = 1;
}
