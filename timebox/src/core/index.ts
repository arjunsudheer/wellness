import {WorkflowRunner, type WorkflowRunnerOptions} from './workflow-runner.js';
import {defaultWorkflowsDirectory, WorkflowStore} from './workflow-store.js';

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
	const store = new WorkflowStore(directory);
	const runner = new WorkflowRunner(store, options);
	store.bindRunningCheck(() => runner.getStatus().running);
	return {store, runner};
}
