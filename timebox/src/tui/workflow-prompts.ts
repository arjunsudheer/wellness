import {failure, success, type Result} from '../core/result.js';
import {normalize} from '../core/workflow.js';
import {parseSpaceDelimitedList} from '../core/workflow-input.js';

export type CreateSession = {values: string[]; index: number};

export const CREATE_PROMPTS = [
	'Workflow name',
	'Time in minutes',
	'Apps (space separated)',
	'Web URLs (space separated)',
	'Files (quote paths with spaces)',
] as const;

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

/**
 * Parses the optional apps, URLs, and files answers collected during `/create`.
 * @param values Raw validated `/create` prompt answers (name, minutes, apps, web URLs, files).
 * @returns Parsed apps, URLs, and files, or the first parsing message.
 */
export function parsePromptLists(
	values: string[],
): Result<{apps: string[]; webUrls: string[]; files: string[]}> {
	const apps = parseSpaceDelimitedList(values[2] ?? '');
	if (!apps.ok) return apps;
	const webUrls = parseSpaceDelimitedList(values[3] ?? '');
	if (!webUrls.ok) return webUrls;
	const files = parseSpaceDelimitedList(values[4] ?? '');
	if (!files.ok) return files;
	return success({
		apps: apps.value,
		webUrls: webUrls.value,
		files: files.value,
	});
}
