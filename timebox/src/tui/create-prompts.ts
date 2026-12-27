import {
	normalize,
	parseSpaceDelimitedList,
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

/**
 Creates an empty `/create` wizard session positioned at the first prompt.
 @returns Initial session state ready for the workflow name prompt.
 */
export function createInitialCreateSession(): CreateSession {
	return {index: 0, apps: [], webUrls: [], files: []};
}

/**
 Validates and parses one `/create` prompt answer once, storing the parsed value on the session.
 Leaves `session.index` unchanged so callers can run extra checks before advancing.
 @param session Current create-wizard state.
 @param answer Raw answer entered by the user.
 @returns Updated session, or a validation error message.
 */
export function applyCreatePromptAnswer(
	session: CreateSession,
	answer: string,
): Result<CreateSession> {
	switch (session.index) {
		case 0: {
			const name = normalize(answer);
			return name.ok ? {ok: true, value: {...session, name: name.value}} : name;
		}

		case 1: {
			const minutes = Number(answer);
			return !Number.isSafeInteger(minutes) || minutes < 1
				? {
						ok: false,
						message: 'Time must be a positive whole number of minutes.',
					}
				: {ok: true, value: {...session, durationMinutes: minutes}};
		}

		case 2: {
			const apps = parseSpaceDelimitedList(answer);
			return apps.ok ? {ok: true, value: {...session, apps: apps.value}} : apps;
		}

		case 3: {
			const webUrls = parseSpaceDelimitedList(answer);
			return webUrls.ok
				? {ok: true, value: {...session, webUrls: webUrls.value}}
				: webUrls;
		}

		case 4: {
			const files = parseSpaceDelimitedList(answer);
			return files.ok
				? {ok: true, value: {...session, files: files.value}}
				: files;
		}

		default: {
			return {
				ok: false,
				message: `Prompt index ${session.index} is invalid for create.`,
			};
		}
	}
}

/**
 Converts a completed `/create` session into a `WorkflowInput`.
 @param session Completed create-wizard state.
 @returns Parsed workflow input, or an error if required fields are missing.
 */
export function createSessionToInput(
	session: CreateSession,
): Result<WorkflowInput> {
	if (session.name === undefined || session.name === '') {
		return {ok: false, message: 'Workflow name is required.'};
	}

	if (session.durationMinutes === undefined) {
		return {ok: false, message: 'Workflow time in minutes is required.'};
	}

	return {
		ok: true,
		value: {
			name: session.name,
			durationMinutes: session.durationMinutes,
			apps: session.apps,
			webUrls: session.webUrls,
			files: session.files,
		},
	};
}
