import type {Workflow} from '../core/index.js';

export type FormattedMessage = {
	text: string;
	boldLineNumbers?: ReadonlySet<number>;
};

/**
 Formats a workflow as a readable heading, time limit, and item lists.
 @param workflow Workflow to display.
 @returns Multiline human-readable workflow details.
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

/**
 Formats workflows grouped by whether they have been run today.
 @param workflows List of workflows to group and format.
 @returns Plain-text status summary.
 */
export function formatStatus(workflows: Workflow[]): string {
	return formatStatusMessage(workflows).text;
}

/**
 Formats workflows grouped by completion status along with bold section header line indices.
 @param workflows List of workflows to group and format.
 @returns Formatted text and bold heading line numbers.
 */
export function formatStatusMessage(workflows: Workflow[]): FormattedMessage {
	return formatGroupedMessage(
		workflows,
		workflow => `- ${workflow.name}`,
		'\n',
	);
}

/**
 Formats all workflows with full details grouped by whether they have been run today.
 @param workflows List of workflows to format.
 @returns Plain-text list of workflow details.
 */
export function formatWorkflowList(workflows: Workflow[]): string {
	return formatWorkflowListMessage(workflows).text;
}

/**
 Formats all workflows with full details along with bold section header line indices.
 @param workflows List of workflows to format.
 @returns Formatted text and bold heading line numbers.
 */
export function formatWorkflowListMessage(
	workflows: Workflow[],
): FormattedMessage {
	return formatGroupedMessage(workflows, formatWorkflow, '\n\n');
}

/**
Groups workflows by completion status for display.
*/
function groupByRunStatus(workflows: Workflow[]): {
	runToday: Workflow[];
	notRun: Workflow[];
} {
	const runToday: Workflow[] = [];
	const notRun: Workflow[] = [];
	for (const workflow of workflows) {
		if (workflow.is_run) {
			runToday.push(workflow);
		} else {
			notRun.push(workflow);
		}
	}

	return {runToday, notRun};
}

/**
Formats grouped workflow sections and records the exact line indices of their headings.
*/
function formatGroupedMessage(
	workflows: Workflow[],
	formatEntry: (workflow: Workflow) => string,
	separator: string,
): FormattedMessage {
	const {runToday, notRun} = groupByRunStatus(workflows);
	const runTodayBody =
		runToday.length > 0
			? runToday
					.map(workflow => formatEntry(workflow))
					.join(separator)
					.split('\n')
			: ['(none)'];
	const notRunBody =
		notRun.length > 0
			? notRun
					.map(workflow => formatEntry(workflow))
					.join(separator)
					.split('\n')
			: ['(none)'];
	const lines = [
		'Run today:',
		...runTodayBody,
		'',
		'Not run yet:',
		...notRunBody,
	];
	return {
		text: lines.join('\n'),
		boldLineNumbers: new Set([0, 2 + runTodayBody.length]),
	};
}

/**
Joins list items with commas or displays `(none)` for an empty list.
*/
function formatList(items: string[]): string {
	return items.length > 0 ? items.join(', ') : '(none)';
}
