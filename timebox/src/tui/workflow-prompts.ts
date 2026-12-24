import {failure, success, type Result} from '../core/result.js';
import {normalize} from '../core/workflow.js';
import {parseSpaceDelimitedList} from '../core/workflow-input.js';

export type WorkflowPromptKind = 'create' | 'edit';

/**
 * Validates one create or edit answer before the UI advances.
 * @param kind Prompt sequence being completed.
 * @param index Zero-based index of the active prompt.
 * @param answer Raw answer entered by the user.
 * @returns Canonical or accepted answer, or a message describing why the prompt should repeat.
 */
export function validatePromptAnswer(
	kind: WorkflowPromptKind,
	index: number,
	answer: string,
	): Result<string> {
	if (kind === 'create' && index === 0) return normalize(answer);
	const durationIndex = kind === 'create' ? 1 : 0;
	if (index === durationIndex) {
		const minutes = Number(answer);
		if (!Number.isInteger(minutes) || minutes < 1) {
			return failure('Time must be a positive whole number of minutes.');
		}
		return success(String(minutes));
	}

	const firstListIndex = durationIndex + 1;
	if (index >= firstListIndex && index <= firstListIndex + 2) {
		const list = parseSpaceDelimitedList(answer);
		return list.ok ? success(answer) : list;
	}

	return failure(`Prompt index ${index} is invalid for ${kind}.`);
}
