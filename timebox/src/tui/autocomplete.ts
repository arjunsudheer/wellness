import {
	ARGUMENT_COMMANDS,
	SLASH_COMMANDS,
	WORKFLOW_NAME_COMMANDS,
} from './commands.js';

export type CompletionTarget =
	| {kind: 'none'}
	| {kind: 'command'; rawPrefix: string; prefix: string}
	| {kind: 'workflow'; command: string; rawPrefix: string; prefix: string};

export type CompletionResolution =
	| {kind: 'none'}
	| {kind: 'match'; value: string}
	| {kind: 'unknown'; message: string};

/**
 Returns the longest common prefix shared by all strings in `values`.
 @param values Non-empty or empty list of candidate strings.
 @returns Longest shared leading substring, or `''` when empty or disjoint.
 */
export function longestCommonPrefix(values: readonly string[]): string {
	const first = values[0];
	if (first === undefined) {
		return '';
	}

	let prefix = first;
	for (let index = 1; index < values.length; index += 1) {
		const candidate = values[index] ?? '';
		while (!candidate.startsWith(prefix)) {
			prefix = prefix.slice(0, -1);
			if (prefix === '') {
				return '';
			}
		}
	}

	return prefix;
}

/**
 Classifies the current draft into command completion, workflow-name completion, or no-op.
 @param input Current raw draft text in the input box.
 @param isCreateMode Whether the `/create` wizard is currently active.
 @returns Parsed completion target.
 */
export function parseCompletionTarget(
	input: string,
	isCreateMode: boolean,
): CompletionTarget {
	if (!input.startsWith('/')) {
		return {kind: 'none'};
	}

	const firstWhitespaceIndex = input.search(/\s/v);
	if (firstWhitespaceIndex === -1) {
		const rawPrefix = input.slice(1);
		return {
			kind: 'command',
			rawPrefix,
			prefix: rawPrefix.toLowerCase(),
		};
	}

	if (isCreateMode) {
		return {kind: 'none'};
	}

	const command = input.slice(1, firstWhitespaceIndex).toLowerCase();
	if (!WORKFLOW_NAME_COMMANDS.has(command)) {
		return {kind: 'none'};
	}

	const rawArgument = input.slice(firstWhitespaceIndex);
	const prefix = rawArgument.trimStart().toLowerCase().replaceAll(/\s+/gv, '-');
	return {
		kind: 'workflow',
		command,
		rawPrefix: rawArgument.trim(),
		prefix,
	};
}

/**
 Resolves slash-command completion for the current prefix.
 Appends a trailing space on unique matches for argument-taking commands so a follow-up Tab can complete arguments.
 Multiple matches extend to their longest common prefix.
 @param rawPrefix Unmodified text typed after `/` for unknown-command messaging.
 @param prefix Lowercased command prefix to match.
 @param isCreateMode When `true`, only `/cancel` is offered.
 @returns Resolved completion string or unknown notice.
 */
export function completeCommand(
	rawPrefix: string,
	prefix: string,
	isCreateMode: boolean,
): CompletionResolution {
	const candidates: readonly string[] = isCreateMode
		? ['cancel']
		: SLASH_COMMANDS;
	const matches = candidates.filter(command => command.startsWith(prefix));

	if (matches.length === 0) {
		return {kind: 'unknown', message: `Unknown command: /${rawPrefix}`};
	}

	if (matches.length === 1) {
		const match = matches[0] ?? '';
		const suffix = !isCreateMode && ARGUMENT_COMMANDS.has(match) ? ' ' : '';
		return {kind: 'match', value: `/${match}${suffix}`};
	}

	return {kind: 'match', value: `/${longestCommonPrefix(matches)}`};
}

/**
 Resolves workflow-name completion for `/show`, `/delete`, or `/run`.
 Multiple matches extend to their longest common prefix.
 @param command Normalized slash command name without leading `/`.
 @param rawPrefix Trimmed raw workflow argument typed by the user.
 @param prefix Normalized partial workflow name prefix.
 @param workflowNames Available workflow names from the store.
 @returns Resolved completion string or unknown notice.
 */
export function completeWorkflow(
	command: string,
	rawPrefix: string,
	prefix: string,
	workflowNames: readonly string[],
): CompletionResolution {
	const sortedNames = [...new Set(workflowNames)].toSorted();
	if (sortedNames.length === 0) {
		return {kind: 'unknown', message: 'No workflows found'};
	}

	const matches = sortedNames.filter(name => name.startsWith(prefix));
	if (matches.length === 0) {
		return {kind: 'unknown', message: `Unknown workflow: ${rawPrefix}`};
	}

	if (matches.length === 1) {
		const match = matches[0] ?? '';
		return {kind: 'match', value: `/${command} ${match}`};
	}

	return {
		kind: 'match',
		value: `/${command} ${longestCommonPrefix(matches)}`,
	};
}
