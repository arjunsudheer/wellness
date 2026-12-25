import {failure, success, type Result} from '../core/result.js';
import {normalize} from '../core/workflow.js';
import {parseSpaceDelimitedList} from '../core/workflow-input.js';

/**
 * Validates one `/create` prompt answer before the UI advances.
 * @param index Zero-based index of the active create prompt.
 * @param answer Raw answer entered by the user.
 * @returns Canonical or accepted answer, or a message describing why the prompt should repeat.
 */
export function validateCreatePromptAnswer(
	index: number,
	answer: string,
): Result<string> {
	if (index === 0) return normalize(answer);
	if (index === 1) {
		const minutes = Number(answer);
		if (!Number.isInteger(minutes) || minutes < 1) {
			return failure('Time must be a positive whole number of minutes.');
		}
		return success(String(minutes));
	}

	if (index >= 2 && index <= 4) {
		const list = parseSpaceDelimitedList(answer);
		return list.ok ? success(answer) : list;
	}

	return failure(`Prompt index ${index} is invalid for create.`);
}
