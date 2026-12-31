import {Logger, type ILogObj} from 'tslog';
import {WorkflowRunner, type WorkflowRunnerOptions} from './workflow-runner.js';
import {defaultWorkflowsDirectory, WorkflowStore} from './workflow-store.js';

export {
	createFileLogger,
	defaultLogsDirectory,
	LOG_FILE_NAMES,
} from './logger.js';

export {createWorkflowPlatform} from './platform.js';
export type {WorkflowPlatform} from './platform.js';
export {WorkflowRunner} from './workflow-runner.js';
export type {RunnerStatus, WorkflowRunnerOptions} from './workflow-runner.js';
export {
	defaultWorkflowsDirectory,
	NORMALIZED_NAME_ERROR,
	NORMALIZED_NAME_PATTERN,
	normalize,
	parseSpaceDelimitedList,
	WORKFLOW_RUNNING_STORE_ERROR,
	WorkflowStore,
} from './workflow-store.js';
export type {
	Result,
	Workflow,
	WorkflowAction,
	WorkflowInput,
} from './workflow-store.js';

/**
 Creates a wired `WorkflowStore` and `WorkflowRunner` pair sharing running-state guards.
 @param directory Directory holding workflow JSON files.
 @param options Optional runner callbacks and test doubles.
 @returns Coupled `{store, runner}` instance.
 */
export function createTimeboxCore(
	directory: string = defaultWorkflowsDirectory(),
	options: WorkflowRunnerOptions = {},
): {store: WorkflowStore; runner: WorkflowRunner} {
	const logger =
		options.logger ??
		new Logger<ILogObj>({type: 'hidden', stack: {capture: 'off'}});
	const store = new WorkflowStore(directory, undefined, logger);
	const runner = new WorkflowRunner(store, {...options, logger});
	store.bindRunningCheck(() => runner.getStatus().running);
	return {store, runner};
}
