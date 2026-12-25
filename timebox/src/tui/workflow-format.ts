import type {Workflow} from '../core/workflow.js';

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

/** Joins list items with commas or displays `(none)` for an empty list. */
function formatList(items: string[]): string {
	return items.length ? items.join(', ') : '(none)';
}
