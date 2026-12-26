import {
	failure,
	normalize,
	parseSpaceDelimitedList,
	success,
	type Result,
	type WorkflowInput,
} from '../core/index.js';

export type CreateSession = {
	index: number;
	name?: string;
	durationMinutes?: number;
	apps: string[];
	webUrls: string[];
	files: string[];
};

export const CREATE_PROMPTS = [
	{prompt: 'Workflow name', label: 'workflow name'},
	{prompt: 'Time in minutes', label: 'time in minutes'},
	{prompt: 'Apps (space separated)', label: 'apps'},
	{prompt: 'Web URLs (space separated)', label: 'web URLs'},
	{prompt: 'Files (quote paths with spaces)', label: 'files'},
] as const;

/** Creates an empty `/create` wizard session positioned at the first prompt. */
export function createInitialCreateSession(): CreateSession {
	return {index: 0, apps: [], webUrls: [], files: []};
}

/**
 * Validates and parses one `/create` prompt answer once, storing the parsed value on the session.
 * Leaves `session.index` unchanged so callers can run extra checks (such as duplicate-name lookup) before advancing.
 * @param session Current create wizard state.
 * @param answer Raw answer entered by the user.
 * @returns Updated session containing the parsed answer, or a failure message explaining what to retry.
 */
export function applyCreatePromptAnswer(
	session: CreateSession,
	answer: string,
): Result<CreateSession> {
	switch (session.index) {
		case 0: {
			const name = normalize(answer);
			if (!name.ok) return name;
			return success({...session, name: name.value});
		}
		case 1: {
			const minutes = Number(answer);
			if (!Number.isInteger(minutes) || minutes < 1) {
				return failure('Time must be a positive whole number of minutes.');
			}
			return success({...session, durationMinutes: minutes});
		}
		case 2: {
			const apps = parseSpaceDelimitedList(answer);
			if (!apps.ok) return apps;
			return success({...session, apps: apps.value});
		}
		case 3: {
			const webUrls = parseSpaceDelimitedList(answer);
			if (!webUrls.ok) return webUrls;
			return success({...session, webUrls: webUrls.value});
		}
		case 4: {
			const files = parseSpaceDelimitedList(answer);
			if (!files.ok) return files;
			return success({...session, files: files.value});
		}
		default:
			return failure(`Prompt index ${session.index} is invalid for create.`);
	}
}

/**
 * Converts a completed `/create` session into a `WorkflowInput` without re-parsing list answers.
 * @param session Session after all prompts have been accepted.
 * @returns Parsed workflow input, or an error if required fields are missing.
 */
export function createSessionToInput(
	session: CreateSession,
): Result<WorkflowInput> {
	if (!session.name) return failure('Workflow name is required.');
	if (session.durationMinutes === undefined) {
		return failure('Workflow time in minutes is required.');
	}
	return success({
		name: session.name,
		durationMinutes: session.durationMinutes,
		apps: session.apps,
		webUrls: session.webUrls,
		files: session.files,
	});
}
