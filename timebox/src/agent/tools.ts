import {tool} from 'langchain';
import {z} from 'zod';
import type {Result, WorkflowRunner, WorkflowStore} from '../core/index.js';

/**
Shared LangChain tool metadata and Zod schemas used by both the host tool executor
and the sandboxed Docker worker so tool contracts cannot drift apart.
*/
export const WORKFLOW_TOOL_DEFS = {
	/* eslint-disable @typescript-eslint/naming-convention -- Tool names match the external LangChain snake_case tool contract. */
	create_workflow: {
		name: 'create_workflow',
		description:
			'Create a new workflow with a name, duration in minutes, and optional apps, web URLs, and files.',
		schema: z.object({
			name: z
				.string()
				.describe('Workflow name (converted to lowercase hyphenated form).'),
			durationMinutes: z
				.number()
				.int()
				.positive()
				.describe('Duration in whole positive minutes.'),
			apps: z
				.array(z.string())
				.optional()
				.describe('Applications to open when starting the workflow.'),
			webUrls: z
				.array(z.string())
				.optional()
				.describe('Web URLs to open when starting the workflow.'),
			files: z
				.array(z.string())
				.optional()
				.describe('File paths to open when starting the workflow.'),
		}),
	},
	show_workflow: {
		name: 'show_workflow',
		description:
			'Show one workflow by name, or all workflows grouped by complete vs. incomplete when name is omitted, plus active timer status.',
		schema: z.object({
			name: z
				.string()
				.optional()
				.describe(
					'Optional workflow name. Omit to show all workflows with completion status.',
				),
		}),
	},
	delete_workflow: {
		name: 'delete_workflow',
		description: 'Delete a saved workflow by name.',
		schema: z.object({
			name: z.string().describe('Name of the workflow to delete.'),
		}),
	},
	run_workflow: {
		name: 'run_workflow',
		description:
			'Mark a workflow complete for today, open its apps, web URLs, and files, and start its timer.',
		schema: z.object({
			name: z.string().describe('Name of the workflow to start.'),
		}),
	},
	set_alerts: {
		name: 'set_alerts',
		description:
			'Turn audible 5-minute, 1-minute, and completion workflow timer alerts on or off. Works anytime.',
		schema: z.object({
			enabled: z
				.boolean()
				.describe('True to turn audible alerts on; false to turn them off.'),
		}),
	},
	stop_workflow: {
		name: 'stop_workflow',
		description: 'Stop the currently running workflow timer.',
		schema: z.object({}),
	},
	/* eslint-enable @typescript-eslint/naming-convention */
} as const;

export type WorkflowToolName = keyof typeof WORKFLOW_TOOL_DEFS;

export type WorkflowAgentCore = {
	store: WorkflowStore;
	runner: WorkflowRunner;
};

/**
Serializes a tool payload as compact JSON for reliable local-model consumption.
*/
function json(value: unknown): string {
	return JSON.stringify(value);
}

/**
 Creates the 6 LangChain workflow tools wrapping `WorkflowStore` and `WorkflowRunner` directly.
 Tools return readable error messages instead of throwing so the ReAct loop can recover cleanly.
 @param core Coupled `{store, runner}` instance used for direct execution.
 @param core.store Workflow store used for `create`, `show`, and `delete`.
 @param core.runner Workflow runner used for `run`, `setAlerts`, `stop`, and `getStatus`.
 @returns Array of 6 LangChain workflow tools.
 */
export function createWorkflowTools({store, runner}: WorkflowAgentCore) {
	const creationTool = tool(
		async ({name, durationMinutes, apps = [], webUrls = [], files = []}) => {
			const created = await store.create({
				name,
				durationMinutes,
				apps,
				webUrls,
				files,
			});
			return created.ok
				? json({
						message: `Workflow created: ${created.value.name}`,
						workflow: created.value,
					})
				: `Could not create workflow: ${created.message}`;
		},
		WORKFLOW_TOOL_DEFS.create_workflow,
	);

	const showWorkflowTool = tool(async ({name}) => {
		const activeTimer = runner.getStatus();
		const found = await store.show(name);
		if (!found.ok) {
			return activeTimer.running
				? json({message: found.message, activeTimer})
				: found.message;
		}

		if (name !== undefined && name.trim() !== '') {
			return json({workflow: found.value[0], activeTimer});
		}

		const runToday = found.value.filter(workflow => workflow.is_run);
		const notRunYet = found.value.filter(workflow => !workflow.is_run);
		return json({runToday, notRunYet, activeTimer});
	}, WORKFLOW_TOOL_DEFS.show_workflow);

	const deletionTool = tool(async ({name}) => {
		const deleted = await store.delete(name);
		return deleted.ok
			? json({message: `Deleted workflow ${deleted.value}.`})
			: `Could not delete workflow: ${deleted.message}`;
	}, WORKFLOW_TOOL_DEFS.delete_workflow);

	const runWorkflowTool = tool(async ({name}) => {
		const started = await runner.run(name);
		return started.ok
			? json({
					message: `Started workflow ${started.value.name} for ${started.value.duration_minutes} minutes and marked it complete for today.`,
					workflow: started.value,
					activeTimer: runner.getStatus(),
				})
			: `Could not start workflow: ${started.message}`;
	}, WORKFLOW_TOOL_DEFS.run_workflow);

	const alertsTool = tool(async ({enabled}) => {
		const updated = runner.setAlerts(enabled);
		return updated.ok
			? json({
					message: `Timer reminders turned ${enabled ? 'on' : 'off'}.`,
					activeTimer: updated.value,
				})
			: `Could not update alerts: ${updated.message}`;
	}, WORKFLOW_TOOL_DEFS.set_alerts);

	const stopWorkflowTool = tool(async () => {
		const stopped = runner.stop();
		return stopped.ok
			? json({
					message: 'Stopped the current workflow.',
					activeTimer: stopped.value,
				})
			: `Could not stop workflow: ${stopped.message}`;
	}, WORKFLOW_TOOL_DEFS.stop_workflow);

	return [
		creationTool,
		showWorkflowTool,
		deletionTool,
		runWorkflowTool,
		alertsTool,
		stopWorkflowTool,
	];
}

/**
 Builds proxy LangChain tools for the sandboxed worker that forward every invocation
 back to the trusted host process instead of accessing local files or processes.
 @param callRemote Async callback that forwards `(name, args)` over stdio RPC to the host.
 @returns Array of 6 proxy tools matching `createWorkflowTools`.
 */
export function createRemoteWorkflowTools(
	callRemote: (
		name: WorkflowToolName,
		arguments_: Record<string, unknown>,
	) => Promise<string>,
): ReturnType<typeof createWorkflowTools> {
	return Object.values(WORKFLOW_TOOL_DEFS).map(definition =>
		tool(
			async (arguments_: Record<string, unknown>) =>
				callRemote(definition.name, arguments_),
			definition as {
				name: WorkflowToolName;
				description: string;
				schema: z.ZodType;
			},
		),
	) as unknown as ReturnType<typeof createWorkflowTools>;
}

/**
 Dispatches an untrusted tool call request from the sandbox against the allowlisted host tools.
 Rejects unknown tool names and validates arguments with each tool's Zod schema before running.
 @param tools Allowlisted host tools returned by `createWorkflowTools`.
 @param name Tool name requested by the sandbox worker.
 @param arguments_ Raw argument object from the sandbox worker.
 @returns Serialized tool output, or an error message if disallowed, invalid, or failing.
 */
export async function executeWorkflowTool(
	tools: ReadonlyArray<ReturnType<typeof createWorkflowTools>[number]>,
	name: string,
	arguments_: Record<string, unknown>,
): Promise<Result<string>> {
	const target = tools.find(item => item.name === name);
	if (!target) {
		return {ok: false, message: `Unknown or disallowed tool: ${name}`};
	}

	const definition = WORKFLOW_TOOL_DEFS[target.name];
	const parsed = definition.schema.safeParse(arguments_);
	if (!parsed.success) {
		return {
			ok: false,
			message: `Invalid arguments for ${name}: ${parsed.error.message}`,
		};
	}

	try {
		const invocable = target as unknown as {
			invoke: (input: unknown) => Promise<unknown>;
		};
		const output = await invocable.invoke(parsed.data);
		return {
			ok: true,
			value: typeof output === 'string' ? output : JSON.stringify(output),
		};
	} catch (error) {
		return {
			ok: false,
			message: error instanceof Error ? error.message : String(error),
		};
	}
}
