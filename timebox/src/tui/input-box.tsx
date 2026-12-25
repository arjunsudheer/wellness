import type {Dispatch, SetStateAction} from 'react';
import {Box, Text, useInput} from 'ink';

type InputBoxProps = {
	value: string;
	placeholder: string;
	onChange: Dispatch<SetStateAction<string>>;
	onSubmit: (value: string) => void;
};

/**
 * Renders the 3-row rounded-border command input box and handles text entry, deletion, and submit keys.
 * Runs as a controlled component so `App` can clear the draft when a workflow finishes or check if it is empty.
 */
export function InputBox({
	value,
	placeholder,
	onChange,
	onSubmit,
}: InputBoxProps) {
	// Use functional updaters so rapid keypresses within a single frame do not overwrite each other.
	// Ctrl/Meta chords are ignored here so `App`'s `Ctrl+C` exit handler and terminal shortcuts keep working.
	useInput((character, key) => {
		if (key.return) {
			onChange('');
			onSubmit(value);
			return;
		}
		if (key.backspace || key.delete) {
			onChange(current => current.slice(0, -1));
			return;
		}
		if (!key.ctrl && !key.meta && character) {
			onChange(current => current + character);
		}
	});

	return (
		<Box borderStyle="round" borderColor="gray" paddingX={1} height={3}>
			<Text color="green" bold>
				›{' '}
			</Text>
			<Text {...(value ? {} : {color: 'gray'})} wrap="truncate">
				{value || placeholder}
			</Text>
			<Text color="gray">▌</Text>
		</Box>
	);
}
