import {useEffect, useRef, type Dispatch, type SetStateAction} from 'react';
import {Box, Text, useInput, usePaste} from 'ink';

type InputBoxProps = {
	value: string;
	placeholder: string;
	onChange: Dispatch<SetStateAction<string>>;
	onSubmit: (value: string) => void;
	onTab?: (currentValue: string) => void;
};

/**
 Renders the 3-row rounded-border command input box and handles text entry, paste, deletion, tab completion, and submit keys.
 Runs as a controlled component so `App` can inspect whether the draft is empty.
 */
export function InputBox({
	value,
	placeholder,
	onChange,
	onSubmit,
	onTab,
}: InputBoxProps) {
	// Mirror the latest draft synchronously so rapid keystrokes followed by Enter in one frame never submit stale text.
	const latestValueRef = useRef(value);
	useEffect(() => {
		latestValueRef.current = value;
	}, [value]);

	const updateValue = (updater: (current: string) => string) => {
		const next = updater(latestValueRef.current);
		latestValueRef.current = next;
		onChange(next);
	};

	// Ctrl/Meta chords are ignored here so `App`'s `Ctrl+C` exit handler and terminal shortcuts keep working.
	useInput((character, key) => {
		if (key.return) {
			const submitted = latestValueRef.current;
			latestValueRef.current = '';
			onChange('');
			onSubmit(submitted);
			return;
		}

		if (key.tab) {
			if (key.eventType !== 'release' && !key.ctrl && !key.meta && !key.shift) {
				onTab?.(latestValueRef.current);
			}

			return;
		}

		if (key.backspace || key.delete) {
			updateValue(current => current.slice(0, -1));
			return;
		}

		if (character !== '' && !key.ctrl && !key.meta) {
			updateValue(current => current + character);
		}
	});

	// Keep pasted text on a single line to match the single-line command prompt.
	usePaste(text => {
		const flattened = text.replaceAll(/\r\n|\r|\n/gv, ' ');
		if (flattened !== '') {
			updateValue(current => current + flattened);
		}
	});

	return (
		<Box borderStyle="round" borderColor="gray" paddingX={1} height={3}>
			<Text bold color="green">
				›{' '}
			</Text>
			<Text {...(value === '' ? {color: 'gray'} : {})} wrap="truncate-start">
				{value === '' ? placeholder : value}
			</Text>
			<Text color="gray">▌</Text>
		</Box>
	);
}
