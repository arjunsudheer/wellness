import type {Workflow} from './workflow.js';
import {WorkflowStore} from './workflow-store.js';
import {
	runWorkflow as executeWorkflow,
	type ActionExecutor,
	type StepTimer,
} from './workflow-runner.js';

/** Shared workflow operations for the CLI, Ink UI, and future agent tools. */
export class WorkflowService {
	constructor(
		private readonly store: WorkflowStore,
		private readonly actionExecutor: ActionExecutor,
		private readonly timer: StepTimer,
	) {}

	listWorkflows(): Promise<Workflow[]> {
		return this.store.list();
	}

	getWorkflow(id: string): Promise<Workflow> {
		return this.store.read(id);
	}

	createWorkflow(input: unknown): Promise<Workflow> {
		return this.store.create(input);
	}

	updateWorkflow(id: string, input: unknown): Promise<Workflow> {
		return this.store.update(id, input);
	}

	deleteWorkflow(id: string): Promise<void> {
		return this.store.delete(id);
	}

	async runWorkflow(
		id: string,
		onWorkflowStart?: (workflow: Workflow) => void,
	): Promise<Workflow> {
		const workflow = await this.store.read(id);
		onWorkflowStart?.(workflow);
		await executeWorkflow(workflow, this.actionExecutor, this.timer);
		return workflow;
	}
}
