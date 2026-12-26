import {failure, success, type Result} from './result.js';

/**
 * Parses whitespace-delimited values and keeps double-quoted entries together.
 * @param input User-entered list, where double quotes group values containing spaces.
 * @returns Parsed list, or a message for malformed quotes or empty quoted entries.
 */
export function parseSpaceDelimitedList(input: string): Result<string[]> {
	const values: string[] = [];
	let current = '';
	let inQuotes = false;
	let hasValue = false;

	const flush = (): Result<void> => {
		if (!hasValue) return success(undefined);
		if (!current.trim()) return failure('List items cannot be empty.');
		values.push(current);
		current = '';
		hasValue = false;
		return success(undefined);
	};

	for (let index = 0; index < input.length; index += 1) {
		const character = input[index];
		if (character === '"') {
			inQuotes = !inQuotes;
			hasValue = true;
			continue;
		}

		if (
			character === '\\' &&
			inQuotes &&
			['"', '\\'].includes(input[index + 1] ?? '')
		) {
			current += input[index + 1];
			index += 1;
			hasValue = true;
			continue;
		}

		if (/\s/.test(character ?? '') && !inQuotes) {
			const flushed = flush();
			if (!flushed.ok) return flushed;
			continue;
		}

		current += character;
		hasValue = true;
	}

	if (inQuotes) {
		return failure(
			'A quoted list item is missing its closing double quote.',
		);
	}

	const flushed = flush();
	if (!flushed.ok) return flushed;

	return success(values);
}
