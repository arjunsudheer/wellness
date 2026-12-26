import {failure, success, type Result} from './result.js';

/**
 Parses whitespace-delimited values and keeps double-quoted entries together.
 @param input User-entered list, where double quotes group values containing spaces.
 @returns Parsed list, or a message for malformed quotes or empty quoted entries.
 */
export function parseSpaceDelimitedList(input: string): Result<string[]> {
	const values: string[] = [];
	let current = '';
	let isInQuotes = false;
	let hasValue = false;

	const flush = (): Result<void> => {
		if (!hasValue) {
			return success(undefined);
		}

		if (current.trim().length === 0) {
			return failure('List items cannot be empty.');
		}

		values.push(current);
		current = '';
		hasValue = false;
		return success(undefined);
	};

	for (let index = 0; index < input.length; index += 1) {
		const character = input[index];
		if (character === '"') {
			isInQuotes = !isInQuotes;
			hasValue = true;
			continue;
		}

		if (
			character === '\\' &&
			isInQuotes &&
			['"', '\\'].includes(input[index + 1] ?? '')
		) {
			current += input[index + 1];
			index += 1;
			hasValue = true;
			continue;
		}

		if (!isInQuotes && /\s/v.test(character ?? '')) {
			const flushed = flush();
			if (!flushed.ok) {
				return flushed;
			}

			continue;
		}

		current += character;
		hasValue = true;
	}

	if (isInQuotes) {
		return failure('A quoted list item is missing its closing double quote.');
	}

	const flushed = flush();
	return flushed.ok ? success(values) : flushed;
}
