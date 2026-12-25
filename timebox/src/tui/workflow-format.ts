import type {Workflow} from '../core/workflow.js';

export const STATUS_SECTION_TITLES: ReadonlySet<string> = new Set([
	'Run today:',
	'Not run yet:',
]);

/**
 * Formats a workflow as a readable heading, time limit, and item lists.
 * @param workflow Workflow to display.
 * @returns Multiline human-readable workflow details.
 */
export function formatWorkflow(workflow: Workflow): string {
	return [
		workflow.name,
		`Status: ${workflow.is_run ? 'complete' : 'not run'}`,
		`Time limit: ${workflow.duration_minutes} minute${workflow.duration_minutes === 1 ? '' : 's'}`,
		`Apps: ${formatList(workflow.apps)}`,
		`Web URLs: ${formatList(workflow.web_urls)}`,
		`Files: ${formatList(workflow.files)}`,
	].join('\n');
}

/** Formats workflows grouped by whether they have been run today. */
export function formatStatus(workflows: Workflow[]): string {
	const runToday = workflows
		.filter(workflow => workflow.is_run)
		.map(workflow => `- ${workflow.name}`);
	const notRun = workflows
		.filter(workflow => !workflow.is_run)
		.map(workflow => `- ${workflow.name}`);
	return [
		'Run today:',
		...(runToday.length ? runToday : ['(none)']),
		'',
		'Not run yet:',
		...(notRun.length ? notRun : ['(none)']),
	].join('\n');
}

/** Formats all workflows with full details grouped by whether they have been run today. */
export function formatWorkflowList(workflows: Workflow[]): string {
	const runToday = workflows
		.filter(workflow => workflow.is_run)
		.map(workflow => formatWorkflow(workflow));
	const notRun = workflows
		.filter(workflow => !workflow.is_run)
		.map(workflow => formatWorkflow(workflow));
	return [
		'Run today:',
		...(runToday.length ? [runToday.join('\n\n')] : ['(none)']),
		'',
		'Not run yet:',
		...(notRun.length ? [notRun.join('\n\n')] : ['(none)']),
	].join('\n');
}

/** Joins list items with commas or displays `(none)` for an empty list. */
function formatList(items: string[]): string {
	return items.length ? items.join(', ') : '(none)';
}
