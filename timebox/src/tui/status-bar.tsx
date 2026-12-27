import {Box, Text} from 'ink';
import type {RunnerStatus} from '../core/index.js';

type StatusBarProps = {
	agentBusy: boolean;
	status: RunnerStatus;
};

/**
 Renders the single-row status bar spaced across the terminal width with `justifyContent="space-between"`.
 Shows the active workflow, agent state, remaining whole minutes, and alert toggle.
 @param props Agent busy state and current `RunnerStatus` snapshot.
 @param props.agentBusy Whether the agent is currently processing a prompt.
 @param props.status Current workflow runner status snapshot.
 @returns Ink status-bar row element.
 */
export function StatusBar({agentBusy, status}: StatusBarProps) {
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
				AGENT{' '}
				<Text color={agentBusy ? 'magenta' : 'gray'}>
					{agentBusy ? 'thinking' : 'idle'}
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
