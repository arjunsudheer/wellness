import {z} from 'zod';

/**
 * Shared LangChain tool metadata and Zod schemas used by both the host tool executor
 * and the sandboxed Docker worker so tool contracts cannot drift apart.
 */
export const WORKFLOW_TOOL_DEFS = {
	list_workflows: {
		name: 'list_workflows',
		description: 'List the names of all saved workflows.',
		schema: z.object({}),
	},
	get_workflow_status: {
		name: 'get_workflow_status',
		description: 'Check which workflows have been run today, which have not, and the active timer state.',
		schema: z.object({}),
	},
	show_workflow: {
		name: 'show_workflow',
		description: 'Show full details of one workflow by name, or all workflows when name is omitted.',
		schema: z.object({
			name: z.string().optional().describe('Optional workflow name. Omit to inspect all workflows.'),
		}),
	},
	create_workflow: {
		name: 'create_workflow',
		description: 'Create a new workflow with a name, duration in minutes, and optional apps, web URLs, and files.',
		schema: z.object({
			name: z.string().describe('Workflow name (converted to lowercase hyphenated form).'),
			durationMinutes: z.number().int().positive().describe('Duration in whole positive minutes.'),
			apps: z.array(z.string()).optional().describe('Applications to open when starting the workflow.'),
			webUrls: z.array(z.string()).optional().describe('Web URLs to open when starting the workflow.'),
			files: z.array(z.string()).optional().describe('File paths to open when starting the workflow.'),
		}),
	},
	edit_workflow: {
		name: 'edit_workflow',
		description: 'Update an existing workflow. Omitted fields keep their current values; the workflow name cannot change.',
		schema: z.object({
			name: z.string().describe('Name of the existing workflow to edit.'),
			durationMinutes: z.number().int().positive().optional().describe('New duration in whole positive minutes.'),
			apps: z.array(z.string()).optional().describe('Replacement list of applications to open.'),
			webUrls: z.array(z.string()).optional().describe('Replacement list of web URLs to open.'),
			files: z.array(z.string()).optional().describe('Replacement list of file paths to open.'),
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
		description: 'Mark a workflow as completed (isRun=true) or not yet run (isRun=false) for today.',
		schema: z.object({
			name: z.string().describe('Name of the workflow to update.'),
			isRun: z.boolean().describe('True to mark completed today; false to mark not run yet.'),
		}),
	},
	run_workflow: {
		name: 'run_workflow',
		description: 'Open all apps, web URLs, and files in a workflow and start its countdown timer.',
		schema: z.object({
			name: z.string().describe('Name of the workflow to start.'),
		}),
	},
	add_workflow_time: {
		name: 'add_workflow_time',
		description: 'Add extra minutes to the currently running workflow timer.',
		schema: z.object({
			minutes: z.number().int().positive().describe('Positive whole number of minutes to add.'),
		}),
	},
	mute_timer_alerts: {
		name: 'mute_timer_alerts',
		description: 'Mute the 5-minute and 1-minute workflow timer reminders.',
		schema: z.object({}),
	},
	unmute_timer_alerts: {
		name: 'unmute_timer_alerts',
		description: 'Unmute the 5-minute and 1-minute workflow timer reminders.',
		schema: z.object({}),
	},
	stop_workflow: {
		name: 'stop_workflow',
		description: 'Stop the currently running workflow timer.',
		schema: z.object({}),
	},
} as const;

export type WorkflowToolName = keyof typeof WORKFLOW_TOOL_DEFS;
