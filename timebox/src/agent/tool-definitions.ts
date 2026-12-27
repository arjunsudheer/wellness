import {z} from 'zod';

/**
 Shared LangChain tool metadata and Zod schemas used by both the host tool executor
 and the sandboxed Docker worker so tool contracts cannot drift apart.
 */
export const WORKFLOW_TOOL_DEFS = {
	/* eslint-disable @typescript-eslint/naming-convention -- Tool names match the external LangChain snake_case tool contract. */
	get_workflow_status: {
		name: 'get_workflow_status',
		description:
			'Read all saved workflows, which ones are completed today, and the active timer state.',
		schema: z.object({}),
	},
	show_workflow: {
		name: 'show_workflow',
		description:
			'Show full details of one workflow by name, or all workflows grouped by complete vs. incomplete when name is omitted.',
		schema: z.object({
			name: z
				.string()
				.optional()
				.describe(
					'Optional workflow name. Omit to show all workflows with details and completion status.',
				),
		}),
	},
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
	delete_workflow: {
		name: 'delete_workflow',
		description: 'Delete a saved workflow by name.',
		schema: z.object({
			name: z.string().describe('Name of the workflow to delete.'),
		}),
	},
	set_workflow_run_status: {
		name: 'set_workflow_run_status',
		description:
			'Mark a workflow as completed (isRun=true) or not yet run (isRun=false) for today.',
		schema: z.object({
			name: z.string().describe('Name of the workflow to update.'),
			isRun: z
				.boolean()
				.describe('True to mark completed today; false to mark not run yet.'),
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
	set_timer_alerts: {
		name: 'set_timer_alerts',
		description:
			'Turn audible 5-minute, 1-minute, and completion workflow timer alerts on or off.',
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
