import {useMemo, useState} from 'react';
import {Box, Text, useInput} from 'ink';

export type Message = {
	id: number;
	role: 'you' | 'timebox' | 'agent';
	text: string;
	boldLineNumbers?: ReadonlySet<number>;
};

type TranscriptLine = {
	key: string;
	role: Message['role'];
	text: string;
	first: boolean;
	bold?: boolean;
};

type MessageBoxProps = {
	messages: Message[];
	columns: number;
	viewportHeight: number;
	allowHomeEndScroll: boolean;
};

/**
 Renders the scrollable message transcript, vertical scrollbar, and scroll-hint divider.
 
 Layout: a flexible row holding the wrapped transcript lines next to a 1-column scrollbar,
 followed by a 1-row divider that doubles as the scroll hint on overflow.
 Handles arrow, Page Up/Down, and optional Home/End scrolling and jumps to the bottom
 whenever a new message arrives.
 */
export function MessageBox({
	messages,
	columns,
	viewportHeight,
	allowHomeEndScroll,
}: MessageBoxProps) {
	// Reserve 4 columns: 2 for outer `paddingX={1}` plus 2 for the scrollbar's `marginLeft={1}` and `width={1}`.
	const width = Math.max(20, columns - 4);
	// Memoize wrapping so scroll/input re-renders skip re-splitting the full transcript.
	const transcriptLines = useMemo(
		() => buildTranscriptLines(messages, width),
		[messages, width],
	);
	const maxScroll = Math.max(0, transcriptLines.length - viewportHeight);
	const lastMessageId = messages.at(-1)?.id;
	// Track scroll offset alongside the latest message id so new messages reset to the bottom without an effect.
	const [scrollState, setScrollState] = useState<{
		offset: number;
		lastMessageId: number | undefined;
	}>({offset: 0, lastMessageId});
	const rawScrollOffset =
		scrollState.lastMessageId === lastMessageId ? scrollState.offset : 0;
	const clampedScrollOffset = Math.min(rawScrollOffset, maxScroll);
	const visibleLines = transcriptLines.slice(
		maxScroll - clampedScrollOffset,
		maxScroll - clampedScrollOffset + viewportHeight,
	);
	const scrollbar = computeScrollbar(
		transcriptLines.length,
		viewportHeight,
		clampedScrollOffset,
	);

	const setScrollOffset = (updater: number | ((current: number) => number)) => {
		setScrollState(previous => {
			const base =
				previous.lastMessageId === lastMessageId ? previous.offset : 0;
			const next = typeof updater === 'function' ? updater(base) : updater;
			return {
				offset: Math.max(0, Math.min(maxScroll, next)),
				lastMessageId,
			};
		});
	};

	const scrollBy = (delta: number) => {
		setScrollOffset(offset => Math.min(offset, maxScroll) + delta);
	};

	// Ink runs every mounted `useInput` listener; this one ignores printable keys so `InputBox` owns text entry.
	// `Home`/`End` are gated by `allowHomeEndScroll` (input empty) to avoid jumping while composing a command.
	useInput((_character, key) => {
		if (key.pageUp) {
			scrollBy(Math.max(1, viewportHeight - 1));
			return;
		}

		if (key.pageDown) {
			scrollBy(-Math.max(1, viewportHeight - 1));
			return;
		}

		if (key.upArrow) {
			scrollBy(1);
			return;
		}

		if (key.downArrow) {
			scrollBy(-1);
			return;
		}

		if (allowHomeEndScroll && key.home) {
			setScrollOffset(maxScroll);
			return;
		}

		if (allowHomeEndScroll && key.end) {
			setScrollOffset(0);
		}
	});

	return (
		<>
			<Box flexDirection="row" flexGrow={1} paddingX={1} overflow="hidden">
				<Box flexDirection="column" flexGrow={1} overflow="hidden">
					{visibleLines.map(line => {
						const fallbackText = line.text === '' ? ' ' : line.text;
						return (
							<Text
								key={line.key}
								{...(line.role === 'you' ? {color: 'cyan'} : {})}
							>
								{line.first && (
									<Text
										bold
										{...(line.role === 'agent' ? {color: 'magenta'} : {})}
									>
										{roleLabel(line.role)}
									</Text>
								)}
								{line.bold ? <Text bold>{line.text}</Text> : fallbackText}
							</Text>
						);
					})}
				</Box>
				<Box flexDirection="column" width={1} marginLeft={1} flexShrink={0}>
					{scrollbar &&
						Array.from({length: viewportHeight}, (_, row) => {
							const isThumb =
								row >= scrollbar.top && row < scrollbar.top + scrollbar.height;
							return (
								<Text key={row} color={isThumb ? 'cyan' : 'gray'}>
									{isThumb ? '┃' : '│'}
								</Text>
							);
						})}
				</Box>
			</Box>
			<Box paddingX={1} height={1} overflow="hidden">
				<Text color="gray">
					{buildDivider(columns, maxScroll, clampedScrollOffset)}
				</Text>
			</Box>
		</>
	);
}

/**
Returns the transcript speaker prefix for a message role.
*/
function roleLabel(role: Message['role']): string {
	if (role === 'you') {
		return 'you › ';
	}

	if (role === 'agent') {
		return 'agent › ';
	}

	return 'timebox › ';
}

/**
 Wraps transcript messages and appends a blank line after each `timebox` or `agent` response.
 */
export function buildTranscriptLines(
	messages: Message[],
	width: number,
): TranscriptLine[] {
	const lines: TranscriptLine[] = [];
	for (const message of messages) {
		lines.push(...wrapMessage(message, width));
		if (message.role === 'timebox' || message.role === 'agent') {
			lines.push({
				key: `gap-${message.id}`,
				role: message.role,
				text: ' ',
				first: false,
			});
		}
	}

	return lines;
}

/**
 Wraps a transcript message to the available width while preserving its speaker label and whitespace.
 @param message Transcript entry to wrap.
 @param width Available text columns.
 @returns Display lines with stable keys and role metadata.
 */
export function wrapMessage(message: Message, width: number): TranscriptLine[] {
	const label = roleLabel(message.role);
	const textWidth = Math.max(8, width - label.length);
	const pieces = message.text.split('\n').flatMap((line, lineNumber) => {
		const isBold = Boolean(message.boldLineNumbers?.has(lineNumber));
		return wrapLine(line, textWidth).map(text => ({text, bold: isBold}));
	});
	return pieces.map((piece, index) => ({
		key: `${message.id}-${index}`,
		role: message.role,
		text: `${index === 0 ? '' : ' '.repeat(label.length)}${piece.text}`,
		first: index === 0,
		bold: piece.bold,
	}));
}

/**
Wraps one logical line while preserving leading indentation and repeated inline spaces.
*/
function wrapLine(line: string, textWidth: number): string[] {
	if (line === '') {
		return [''];
	}

	const tokens = line.match(/\s+|\S+/gv) ?? [];
	const result: string[] = [];
	let current = '';
	let currentLength = 0;
	let pendingSpace = '';
	let pendingSpaceLength = 0;

	for (const token of tokens) {
		if (/^\s+$/v.test(token)) {
			if (current === '') {
				const indent = [...token].slice(0, textWidth);
				current = indent.join('');
				currentLength = indent.length;
			} else {
				pendingSpace = token;
				pendingSpaceLength = [...token].length;
			}

			continue;
		}

		for (const chunk of splitLongWord(token, textWidth)) {
			const chunkLength = [...chunk].length;
			if (
				current !== '' &&
				currentLength + pendingSpaceLength + chunkLength > textWidth
			) {
				result.push(current);
				current = chunk;
				currentLength = chunkLength;
			} else {
				current += pendingSpace + chunk;
				currentLength += pendingSpaceLength + chunkLength;
			}

			pendingSpace = '';
			pendingSpaceLength = 0;
		}
	}

	result.push(current);
	return result;
}

/**
Breaks a single word exceeding `width` Unicode code points into line-sized chunks without splitting surrogate pairs.
*/
function splitLongWord(word: string, width: number): string[] {
	const codePoints = [...word];
	if (codePoints.length <= width) {
		return [word];
	}

	const chunks: string[] = [];
	for (let index = 0; index < codePoints.length; index += width) {
		chunks.push(codePoints.slice(index, index + width).join(''));
	}

	return chunks;
}

/**
 Computes the thumb height and top row for a vertical scrollbar.
 @param totalLines Total wrapped transcript lines.
 @param viewportHeight Visible row count.
 @param scrollOffset Lines scrolled up from the bottom (`0` is at the bottom).
 @returns Thumb start row and height, or `undefined` when all content fits.
 */
export function computeScrollbar(
	totalLines: number,
	viewportHeight: number,
	scrollOffset: number,
): {top: number; height: number} | undefined {
	if (totalLines <= viewportHeight || viewportHeight <= 0) {
		return undefined;
	}

	const maxScroll = totalLines - viewportHeight;
	const clampedOffset = Math.max(0, Math.min(scrollOffset, maxScroll));
	const height = Math.max(
		1,
		Math.min(
			viewportHeight,
			Math.round((viewportHeight / totalLines) * viewportHeight),
		),
	);
	const maxTop = viewportHeight - height;
	const scrollTop = maxScroll - clampedOffset;
	const top =
		maxScroll === 0 ? 0 : Math.round((scrollTop / maxScroll) * maxTop);
	return {top, height};
}

/**
Builds the divider rule with an optional scroll hint when the transcript overflows.
*/
export function buildDivider(
	columns: number,
	maxScroll: number,
	scrollOffset: number,
): string {
	const width = Math.max(0, columns - 2);
	if (width === 0) {
		return '';
	}

	let label = '';
	if (maxScroll > 0 && scrollOffset > 0) {
		label = ` ↓ ${scrollOffset} more below · End for latest `;
	} else if (maxScroll > 0) {
		label = ' ↑/↓ scroll ';
	}

	if (label === '' || label.length + 2 >= width) {
		return '─'.repeat(width);
	}

	const left = width - label.length - 2;
	return `${'─'.repeat(left)}${label}──`;
}
