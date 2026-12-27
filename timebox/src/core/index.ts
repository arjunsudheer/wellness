import {createNoopLogger} from './logger.js';
import {WorkflowRunner, type WorkflowRunnerOptions} from './workflow-runner.js';
import {defaultWorkflowsDirectory, WorkflowStore} from './workflow-store.js';

export {
	createFileLogger,
	createNoopLogger,
	createTraceId,
	defaultLogsDirectory,
	formatLogLine,
	LOG_FILE_NAMES,
	truncateForLog,
} from './logger.js';
export type {
	AgentTraceEvent,
	LogFields,
	LogLevel,
	LogSource,
	TimeboxLogger,
} from './logger.js';

export {
	commandForAction,
	isWslEnvironment,
	speechCommandsForMessage,
	WORKFLOW_STOPPED_MESSAGE,
	WorkflowRunner,
} from './workflow-runner.js';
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
	const logger = options.logger ?? createNoopLogger();
	const store = new WorkflowStore(directory, undefined, logger);
	const runner = new WorkflowRunner(store, {...options, logger});
	store.bindRunningCheck(() => runner.getStatus().running);
	return {store, runner};
}
