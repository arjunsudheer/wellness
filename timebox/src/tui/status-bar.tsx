import {Box, Text} from 'ink';
import type {TimerSnapshot} from '../core/index.js';

type StatusBarProps = {
	agentBusy: boolean;
	timerSnapshot: TimerSnapshot;
};

/**
 Renders the single-row status bar spaced across the terminal width with `justifyContent="space-between"`.
 Shows the active workflow, agent state, remaining whole minutes, and alert toggle.
 */
export function StatusBar({agentBusy, timerSnapshot}: StatusBarProps) {
	const workflowStatus =
		timerSnapshot.workflow === '' ? 'idle' : timerSnapshot.workflow;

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
					{timerSnapshot.running
						? formatMinutes(timerSnapshot.remainingSeconds)
						: '--'}
				</Text>
			</Text>
			<Text>
				ALERTS{' '}
				<Text color={timerSnapshot.alertsEnabled ? 'green' : 'red'}>
					{timerSnapshot.alertsEnabled ? 'on' : 'off'}
				</Text>
			</Text>
		</Box>
	);
}

/**
Converts remaining seconds to a non-negative whole-minute readout rounded up.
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
