/** Parses a whitespace-delimited prompt, keeping double-quoted values together. */
export function parseSpaceDelimitedList(input: string): string[] {
	const values: string[] = [];
	let current = '';
	let inQuotes = false;
	let hasValue = false;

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
			if (hasValue) {
				if (!current.trim()) {
					throw new TypeError('List items cannot be empty.');
				}
				values.push(current);
				current = '';
				hasValue = false;
			}
			continue;
		}

		current += character;
		hasValue = true;
	}

	if (inQuotes) {
		throw new TypeError(
			'A quoted list item is missing its closing double quote.',
		);
	}
	if (hasValue) {
		if (!current.trim()) {
			throw new TypeError('List items cannot be empty.');
		}
		values.push(current);
	}

	return values;
}
