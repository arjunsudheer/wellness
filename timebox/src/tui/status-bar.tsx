import {Box, Text} from 'ink';
import type {RunnerStatus} from '../core/index.js';

export const STATUS_NOTICE_DURATION_MS = 5000;

type StatusBarProps = {
	status: RunnerStatus;
	notice?: string | undefined;
};

/**
 Renders the single-row status bar spaced across the terminal width with `justifyContent="space-between"`.
 Shows the active workflow, remaining whole minutes, and alert toggle, or replaces the full row with a centered transient notice when `notice` is provided.
 @param props Current `RunnerStatus` snapshot and optional centered notice text.
 @param props.status Current workflow runner status snapshot.
 @param props.notice Optional transient notice that replaces the full status bar row.
 @returns Ink status-bar row element.
 */
export function StatusBar({status, notice}: StatusBarProps) {
	if (notice !== undefined && notice !== '') {
		return (
			<Box paddingX={1} justifyContent="center" height={1} overflow="hidden">
				<Text color="yellow" wrap="truncate-end">
					{notice}
				</Text>
			</Box>
		);
	}

	const workflowStatus = status.workflow === '' ? 'idle' : status.workflow;

	return (
		<Box paddingX={1} justifyContent="space-between">
			<Text>
				WORKFLOW{' '}
				<Text color={workflowStatus === 'idle' ? 'gray' : 'cyan'}>
					{workflowStatus}
				</Text>
			</Text>
			<Text>
				TIME{' '}
				<Text color="yellow">
					{status.running ? formatMinutes(status.remainingSeconds) : '--'}
				</Text>
			</Text>
			<Text>
				ALERTS{' '}
				<Text color={status.alertsEnabled ? 'green' : 'red'}>
					{status.alertsEnabled ? 'on' : 'off'}
				</Text>
			</Text>
		</Box>
	);
}

/**
 Converts remaining seconds to a non-negative whole-minute readout rounded up.
 @param seconds Remaining seconds on the countdown.
 @returns Whole minutes remaining (`>= 0`).
 */
export function remainingWholeMinutes(seconds: number): number {
	return Math.max(0, Math.ceil(seconds / 60));
}

/**
 Formats remaining timer seconds rounded up to whole minutes.
 @param seconds Non-negative remaining seconds.
 @returns Timer display string such as `29 minutes` or `1 minute`.
 */
export function formatMinutes(seconds: number): string {
	const minutes = remainingWholeMinutes(seconds);
	return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}
