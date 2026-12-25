import {tool} from 'langchain';
import {normalize, type Result, type TimerSnapshot, type Workflow, type WorkflowStore} from '../core/index.js';
import {WORKFLOW_TOOL_DEFS, type WorkflowToolName} from './tool-definitions.js';

/** State-changing workflow events emitted by agent tools so the TUI can reflect them live. */
export type WorkflowAgentEvent =
	| {type: 'created'; workflow: Workflow}
	| {type: 'deleted'; name: string}
	| {type: 'run_status_changed'; workflow: Workflow}
	| {type: 'started'; workflow: Workflow}
	| {type: 'alerts_changed'; enabled: boolean; snapshot: TimerSnapshot}
	| {type: 'stopped'; snapshot: TimerSnapshot};

/** Live workflow capabilities injected by the host (typically the Ink TUI). */
export type WorkflowAgentHost = {
	store: WorkflowStore;
	startWorkflow: (name: string) => Promise<Result<Workflow>>;
	setAlertsEnabled: (enabled: boolean) => TimerSnapshot;
	stopWorkflow: () => Result<TimerSnapshot>;
	getTimerSnapshot: () => TimerSnapshot;
	onEvent?: (event: WorkflowAgentEvent) => void;
};

/** Serializes a tool payload as compact JSON for reliable local-model consumption. */
function json(value: unknown): string {
	return JSON.stringify(value);
}

/** Reads all workflows listed in the store in sorted name order. */
async function readAllWorkflows(store: WorkflowStore): Promise<Result<Workflow[]>> {
	const listed = await store.listNames();
	if (!listed.ok) return listed;
	const results = await Promise.all(listed.value.map(async name => store.read(name)));
	const failed = results.find(result => !result.ok);
	if (failed && !failed.ok) return failed;
	return {ok: true, value: results.flatMap(result => (result.ok ? [result.value] : []))};
}

/**
 * Creates the full set of LangChain workflow tools matching the TUI's workflow actions.
 * Tools return readable error messages instead of throwing so the ReAct loop can recover cleanly.
 * @param host Live store, timer/launcher controls, and event sink shared with the TUI.
 * @returns Array of LangChain tools to execute directly in user space or via the sandbox RPC host.
 */
export function createWorkflowTools(host: WorkflowAgentHost) {
	const getWorkflowStatusTool = tool(
		async () => {
			const workflows = await readAllWorkflows(host.store);
			if (!workflows.ok) return `Error reading workflow status: ${workflows.message}`;
			const runToday = workflows.value.filter(workflow => workflow.is_run).map(workflow => workflow.name);
			const notRunYet = workflows.value.filter(workflow => !workflow.is_run).map(workflow => workflow.name);
			return json({
				workflows: workflows.value,
				runToday,
				notRunYet,
				activeTimer: host.getTimerSnapshot(),
			});
		},
		WORKFLOW_TOOL_DEFS.get_workflow_status,
	);

	const showWorkflowTool = tool(
		async ({name}) => {
			if (!name?.trim()) {
				const workflows = await readAllWorkflows(host.store);
				if (!workflows.ok) return `Error reading workflows: ${workflows.message}`;
				const runToday = workflows.value.filter(workflow => workflow.is_run);
				const notRunYet = workflows.value.filter(workflow => !workflow.is_run);
				return json({runToday, notRunYet});
			}

			const normalized = normalize(name);
			if (!normalized.ok) return `Invalid workflow name: ${normalized.message}`;
			const found = await host.store.read(normalized.value);
			if (!found.ok) return found.message;
			return json(found.value);
		},
		WORKFLOW_TOOL_DEFS.show_workflow,
	);

	const createWorkflowTool = tool(
		async ({name, durationMinutes, apps, webUrls, files}) => {
			const created = await host.store.create({
				name,
				durationMinutes,
				apps: apps ?? [],
				webUrls: webUrls ?? [],
				files: files ?? [],
			});
			if (!created.ok) return `Could not create workflow: ${created.message}`;
			host.onEvent?.({type: 'created', workflow: created.value});
			return json({message: `Workflow created: ${created.value.name}`, workflow: created.value});
		},
		WORKFLOW_TOOL_DEFS.create_workflow,
	);

	const deleteWorkflowTool = tool(
		async ({name}) => {
			const normalized = normalize(name);
			if (!normalized.ok) return `Invalid workflow name: ${normalized.message}`;
			const deleted = await host.store.delete(normalized.value);
			if (!deleted.ok) return `Could not delete workflow: ${deleted.message}`;
			host.onEvent?.({type: 'deleted', name: normalized.value});
			return json({message: `Deleted workflow ${normalized.value}.`});
		},
		WORKFLOW_TOOL_DEFS.delete_workflow,
	);

	const setWorkflowRunStatusTool = tool(
		async ({name, isRun}) => {
			const normalized = normalize(name);
			if (!normalized.ok) return `Invalid workflow name: ${normalized.message}`;
			const updated = await host.store.setRunStatus(normalized.value, isRun);
			if (!updated.ok) return `Could not update run status: ${updated.message}`;
			host.onEvent?.({type: 'run_status_changed', workflow: updated.value});
			return json({
				message: `Marked ${updated.value.name} as ${isRun ? 'complete' : 'not run'} for today.`,
				workflow: updated.value,
			});
		},
		WORKFLOW_TOOL_DEFS.set_workflow_run_status,
	);

	const runWorkflowTool = tool(
		async ({name}) => {
			const normalized = normalize(name);
			if (!normalized.ok) return `Invalid workflow name: ${normalized.message}`;
			const started = await host.startWorkflow(normalized.value);
			if (!started.ok) return `Could not start workflow: ${started.message}`;
			host.onEvent?.({type: 'started', workflow: started.value});
			return json({
				message: `Started workflow ${started.value.name} for ${started.value.duration_minutes} minutes and marked it complete for today.`,
				workflow: started.value,
				activeTimer: host.getTimerSnapshot(),
			});
		},
		WORKFLOW_TOOL_DEFS.run_workflow,
	);

	const setTimerAlertsTool = tool(
		async ({enabled}) => {
			const snapshot = host.setAlertsEnabled(enabled);
			host.onEvent?.({type: 'alerts_changed', enabled, snapshot});
			return json({
				message: `Timer reminders turned ${enabled ? 'on' : 'off'}.`,
				activeTimer: snapshot,
			});
		},
		WORKFLOW_TOOL_DEFS.set_timer_alerts,
	);

	const stopWorkflowTool = tool(
		async () => {
			const stopped = host.stopWorkflow();
			if (!stopped.ok) return `Could not stop workflow: ${stopped.message}`;
			host.onEvent?.({type: 'stopped', snapshot: stopped.value});
			return json({
				message: 'Stopped the current workflow.',
				activeTimer: stopped.value,
			});
		},
		WORKFLOW_TOOL_DEFS.stop_workflow,
	);

	return [
		getWorkflowStatusTool,
		showWorkflowTool,
		createWorkflowTool,
		deleteWorkflowTool,
		setWorkflowRunStatusTool,
		runWorkflowTool,
		setTimerAlertsTool,
		stopWorkflowTool,
	];
}

/**
 * Builds proxy LangChain tools for the sandboxed worker that forward every invocation
 * to the trusted host process instead of accessing local files or processes.
 * @param callRemote Async RPC callback sending `(toolName, args)` over stdio to the host.
 * @returns Array of LangChain proxy tools sharing the exact schemas of `createWorkflowTools`.
 */
export function createRemoteWorkflowTools(
	callRemote: (name: WorkflowToolName, args: Record<string, unknown>) => Promise<string>,
) {
	return [
		tool(args => callRemote('get_workflow_status', args), WORKFLOW_TOOL_DEFS.get_workflow_status),
		tool(args => callRemote('show_workflow', args), WORKFLOW_TOOL_DEFS.show_workflow),
		tool(args => callRemote('create_workflow', args), WORKFLOW_TOOL_DEFS.create_workflow),
		tool(args => callRemote('delete_workflow', args), WORKFLOW_TOOL_DEFS.delete_workflow),
		tool(args => callRemote('set_workflow_run_status', args), WORKFLOW_TOOL_DEFS.set_workflow_run_status),
		tool(args => callRemote('run_workflow', args), WORKFLOW_TOOL_DEFS.run_workflow),
		tool(args => callRemote('set_timer_alerts', args), WORKFLOW_TOOL_DEFS.set_timer_alerts),
		tool(args => callRemote('stop_workflow', args), WORKFLOW_TOOL_DEFS.stop_workflow),
	];
}

/**
 * Dispatches an untrusted tool call request from the sandbox against the allowlisted host tools.
 * Rejects unknown tool names and validates arguments with each tool's Zod schema before running.
 * @param tools Allowlisted user-space workflow tools returned by `createWorkflowTools`.
 * @param name Tool name requested by the sandboxed worker.
 * @param args Raw argument object requested by the sandboxed worker.
 * @returns Success with the serialized tool result, or failure with a readable validation/execution error.
 */
export async function executeWorkflowTool(
	tools: ReadonlyArray<ReturnType<typeof createWorkflowTools>[number]>,
	name: string,
	args: Record<string, unknown>,
): Promise<Result<string>> {
	const target = tools.find(item => item.name === name);
	if (!target) {
		return {ok: false, message: `Unknown or disallowed tool: ${name}`};
	}

	const def = WORKFLOW_TOOL_DEFS[target.name];
	const parsed = def.schema.safeParse(args);
	if (!parsed.success) {
		return {ok: false, message: `Invalid arguments for ${name}: ${parsed.error.message}`};
	}

	try {
		const invocable = target as unknown as {invoke: (input: unknown) => Promise<unknown>};
		const output = await invocable.invoke(parsed.data);
		return {ok: true, value: typeof output === 'string' ? output : JSON.stringify(output)};
	} catch (error) {
		return {ok: false, message: error instanceof Error ? error.message : String(error)};
	}
}
