import {randomUUID} from 'node:crypto';
import {
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	unlink,
	writeFile,
} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {z} from 'zod';
import {createNoopLogger, type TimeboxLogger} from './logger.js';

export type Result<T> = {ok: true; value: T} | {ok: false; message: string};

export const NORMALIZED_NAME_PATTERN = /^[0-9a-z]+(?:-[0-9a-z]+)*$/v;
export const NORMALIZED_NAME_ERROR =
	'Workflow name must use lowercase letters, numbers, and single hyphens between words.';
export const WORKFLOW_RUNNING_STORE_ERROR =
	'Cannot run this command while a workflow is running.';

/**
 Converts a workflow name to its canonical lowercase, hyphenated form.
 @param name User-entered workflow name.
 @returns Canonical name or a message when its characters or hyphen placement are invalid.
 */
export function normalize(name: string): Result<string> {
	const normalized = name.trim().toLowerCase().replaceAll(/\s+/gv, '-');
	return NORMALIZED_NAME_PATTERN.test(normalized)
		? {ok: true, value: normalized}
		: {ok: false, message: NORMALIZED_NAME_ERROR};
}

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
			return {ok: true, value: undefined};
		}

		if (current.trim().length === 0) {
			return {ok: false, message: 'List items cannot be empty.'};
		}

		values.push(current);
		current = '';
		hasValue = false;
		return {ok: true, value: undefined};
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
		return {
			ok: false,
			message: 'A quoted list item is missing its closing double quote.',
		};
	}

	const flushed = flush();
	return flushed.ok ? {ok: true, value: values} : flushed;
}

/**
Creates a Zod schema for a list of non-empty strings with user-facing item errors.
*/
function stringListSchema(label: string) {
	return z.array(
		z
			.string({error: `${label} item must be a non-empty string.`})
			.refine(item => item.trim().length > 0, {
				error: `${label} item must be a non-empty string.`,
			}),
		{error: `${label} must be a list of strings.`},
	);
}

const durationSchema = z
	.number({error: 'Workflow time must be a positive whole number of minutes.'})
	.int({error: 'Workflow time must be a positive whole number of minutes.'})
	.positive({
		error: 'Workflow time must be a positive whole number of minutes.',
	});

const normalizedInputNameSchema = z
	.string({error: 'workflow name must be a non-empty string.'})
	.transform((value, context) => {
		const normalized = normalize(value);
		if (!normalized.ok) {
			context.addIssue({
				code: 'custom',
				message: normalized.message,
			});
			return z.NEVER;
		}

		return normalized.value;
	});

const storedNameSchema = z
	.string({error: 'Stored workflow name must already be normalized.'})
	.regex(NORMALIZED_NAME_PATTERN, {
		error: 'Stored workflow name must already be normalized.',
	});

const workflowInputSchema = z.strictObject({
	name: normalizedInputNameSchema,
	durationMinutes: durationSchema,
	apps: stringListSchema('apps'),
	webUrls: stringListSchema('web URLs'),
	files: stringListSchema('files'),
});

/* eslint-disable @typescript-eslint/naming-convention -- Persisted workflow JSON schema keys. */
const workflowSchema = z.strictObject({
	schema_version: z.literal(1, {error: 'Workflow must use schema_version 1.'}),
	name: storedNameSchema,
	duration_minutes: durationSchema,
	apps: stringListSchema('apps'),
	web_urls: stringListSchema('web URLs'),
	files: stringListSchema('files'),
	is_run: z.boolean({error: 'Workflow is_run must be a boolean.'}),
});
/* eslint-enable @typescript-eslint/naming-convention */

export type Workflow = z.infer<typeof workflowSchema>;

export type WorkflowInput = z.infer<typeof workflowInputSchema>;

export type WorkflowAction =
	| {type: 'open_app'; app: string}
	| {type: 'open_url'; url: string}
	| {type: 'open_file'; path: string};

const FIELD_LABELS: Readonly<Record<string, string>> = {
	apps: 'apps',
	webUrls: 'web URLs',
	// eslint-disable-next-line @typescript-eslint/naming-convention
	web_urls: 'web URLs',
	files: 'files',
};

/**
Formats the first Zod validation issue into a concise user-facing error message.
*/
function formatZodIssue(error: z.ZodError, objectLabel: string): string {
	const issue = error.issues[0];
	if (!issue) {
		return `Invalid ${objectLabel}.`;
	}

	if (
		issue.code === 'unrecognized_keys' &&
		issue.keys[0] !== undefined &&
		issue.keys[0] !== ''
	) {
		return `${objectLabel} contains unsupported field '${issue.keys[0]}'.`;
	}

	if (issue.path.length === 0 && issue.code === 'invalid_type') {
		return `${objectLabel} must be an object.`;
	}

	if (issue.path.length === 2 && typeof issue.path[1] === 'number') {
		const field = String(issue.path[0]);
		const label = FIELD_LABELS[field] ?? field;
		return `${label} item ${issue.path[1] + 1} must be a non-empty string.`;
	}

	return issue.message;
}

/**
 Returns the configured workflow storage directory, or `~/.timebox/workflows` by default.
 @param environment Environment mapping to inspect for `TIMEBOX_DATA_DIR`.
 @returns Absolute path to the workflow directory.
 */
export function defaultWorkflowsDirectory(
	environment: NodeJS.ProcessEnv = process.env,
): string {
	return (
		environment['TIMEBOX_DATA_DIR'] ??
		path.join(homedir(), '.timebox', 'workflows')
	);
}

/**
Checks whether a caught error carries a specific Node filesystem error code.
*/
function hasErrorCode(error: unknown, code: string): boolean {
	return error instanceof Error && 'code' in error && error.code === code;
}

/**
Converts an unknown thrown value into a readable message string.
*/
function toErrorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
Stores current-schema workflows as JSON files named after their normalized names.
Exposes the four store commands: `create`, `show`, `delete`, and `setRunStatus`.
All commands are blocked while a workflow is currently running.
*/
export class WorkflowStore {
	private readonly directory: string;
	private isWorkflowRunning: () => boolean;
	private readonly logger: TimeboxLogger;

	/**
	 Creates a workflow store backed by the given directory.
	 @param directory Directory where normalized workflow-name JSON files are stored.
	 @param isWorkflowRunning Optional predicate returning `true` while a workflow is running.
	 @param logger Optional structured logger for backend events and errors.
	 */
	constructor(
		directory: string,
		isWorkflowRunning: () => boolean = () => false,
		logger: TimeboxLogger = createNoopLogger(),
	) {
		this.directory = directory;
		this.isWorkflowRunning = isWorkflowRunning;
		this.logger = logger;
	}

	/**
	Normalizes and validates a user-supplied workflow name.
	*/
	private normalizeName(name: string): Result<string> {
		return normalize(name);
	}

	/**
	Reads, parses, and validates one persisted workflow JSON file by normalized name.
	*/
	private async readFile(name: string): Promise<Result<Workflow>> {
		const filePath = path.join(this.directory, `${name}.json`);
		let contents: string;
		try {
			contents = await readFile(filePath, 'utf8');
		} catch (error) {
			return {
				ok: false,
				message: hasErrorCode(error, 'ENOENT')
					? `Workflow '${name}' was not found.`
					: toErrorMessage(error),
			};
		}

		let parsed: unknown;
		try {
			parsed = JSON.parse(contents);
		} catch {
			return {ok: false, message: `Workflow '${name}' contains invalid JSON.`};
		}

		const validated = workflowSchema.safeParse(parsed);
		if (!validated.success) {
			return {
				ok: false,
				message: formatZodIssue(validated.error, 'workflow'),
			};
		}

		if (validated.data.name !== name) {
			return {
				ok: false,
				message: `Workflow file '${name}.json' must contain matching normalized name '${name}'.`,
			};
		}

		return {ok: true, value: validated.data};
	}

	/**
	 Attaches the runtime running-state predicate (used when wiring `WorkflowStore` with `WorkflowRunner`).
	 @param isWorkflowRunning Predicate returning `true` while a workflow is active.
	 */
	bindRunningCheck(isWorkflowRunning: () => boolean): void {
		this.isWorkflowRunning = isWorkflowRunning;
	}

	/**
	 Validates and exclusively creates a workflow JSON file.
	 @param value Unknown input checked against the workflow-create schema.
	 @returns The created workflow, or a running-state, validation, duplicate, or filesystem error.
	 */
	async create(value: unknown): Promise<Result<Workflow>> {
		if (this.isWorkflowRunning()) {
			this.logger.error('backend', 'store.create.failed', {
				error: WORKFLOW_RUNNING_STORE_ERROR,
			});
			return {ok: false, message: WORKFLOW_RUNNING_STORE_ERROR};
		}

		const parsed = workflowInputSchema.safeParse(value);
		if (!parsed.success) {
			const message = formatZodIssue(parsed.error, 'workflow input');
			this.logger.error('backend', 'store.create.failed', {error: message});
			return {ok: false, message};
		}

		const normalized = this.normalizeName(parsed.data.name);
		if (!normalized.ok) {
			this.logger.error('backend', 'store.create.failed', {
				error: normalized.message,
			});
			return normalized;
		}

		/* eslint-disable @typescript-eslint/naming-convention -- Persisted workflow JSON schema keys. */
		const workflow: Workflow = {
			schema_version: 1,
			name: normalized.value,
			duration_minutes: parsed.data.durationMinutes,
			apps: parsed.data.apps,
			web_urls: parsed.data.webUrls,
			files: parsed.data.files,
			is_run: false,
		};
		/* eslint-enable @typescript-eslint/naming-convention */

		const filePath = path.join(this.directory, `${workflow.name}.json`);
		try {
			await mkdir(this.directory, {recursive: true});
			await writeFile(filePath, `${JSON.stringify(workflow, null, 2)}\n`, {
				flag: 'wx',
			});
			this.logger.info('backend', 'store.create', {
				name: workflow.name,
				durationMinutes: workflow.duration_minutes,
				appsCount: workflow.apps.length,
				webUrlsCount: workflow.web_urls.length,
				filesCount: workflow.files.length,
			});
			return {ok: true, value: workflow};
		} catch (error) {
			const message = hasErrorCode(error, 'EEXIST')
				? `Workflow '${workflow.name}' already exists.`
				: toErrorMessage(error);
			this.logger.error('backend', 'store.create.failed', {
				name: workflow.name,
				error: message,
			});
			return {ok: false, message};
		}
	}

	/**
	 Reads and validates one workflow by name, or all workflows sorted by name when omitted.
	 @param name Optional workflow name (normalized before lookup).
	 @returns Matching validated workflow(s), or a running-state, validation, or read error.
	 */
	async show(name?: string): Promise<Result<Workflow[]>> {
		if (this.isWorkflowRunning()) {
			this.logger.error('backend', 'store.show.failed', {
				name: name ?? 'all',
				error: WORKFLOW_RUNNING_STORE_ERROR,
			});
			return {ok: false, message: WORKFLOW_RUNNING_STORE_ERROR};
		}

		const trimmed = name?.trim();
		if (trimmed !== undefined && trimmed !== '') {
			const normalized = this.normalizeName(trimmed);
			if (!normalized.ok) {
				this.logger.error('backend', 'store.show.failed', {
					name: trimmed,
					error: normalized.message,
				});
				return normalized;
			}

			const found = await this.readFile(normalized.value);
			if (!found.ok) {
				this.logger.error('backend', 'store.show.failed', {
					name: normalized.value,
					error: found.message,
				});
				return found;
			}

			this.logger.info('backend', 'store.show', {
				name: normalized.value,
				count: 1,
			});
			return {ok: true, value: [found.value]};
		}

		let entries: string[];
		try {
			entries = await readdir(this.directory);
		} catch (error) {
			if (hasErrorCode(error, 'ENOENT')) {
				this.logger.info('backend', 'store.show', {name: 'all', count: 0});
				return {ok: true, value: []};
			}

			const message = toErrorMessage(error);
			this.logger.error('backend', 'store.show.failed', {
				name: 'all',
				error: message,
			});
			return {ok: false, message};
		}

		const names = entries
			.filter(entry => entry.endsWith('.json'))
			.map(entry => path.basename(entry, '.json'))
			.toSorted();

		const workflows: Workflow[] = [];
		for (const workflowName of names) {
			// eslint-disable-next-line no-await-in-loop -- Sequential read preserves deterministic first-error reporting.
			const found = await this.readFile(workflowName);
			if (!found.ok) {
				this.logger.error('backend', 'store.show.failed', {
					name: workflowName,
					error: found.message,
				});
				return found;
			}

			workflows.push(found.value);
		}

		this.logger.info('backend', 'store.show', {
			name: 'all',
			count: workflows.length,
		});
		return {ok: true, value: workflows};
	}

	/**
	 Deletes an existing workflow file.
	 @param name Workflow name (normalized before removal).
	 @returns Success after removal, or a running-state, validation, missing-file, or filesystem error.
	 */
	async delete(name: string): Promise<Result<string>> {
		if (this.isWorkflowRunning()) {
			this.logger.error('backend', 'store.delete.failed', {
				name,
				error: WORKFLOW_RUNNING_STORE_ERROR,
			});
			return {ok: false, message: WORKFLOW_RUNNING_STORE_ERROR};
		}

		const normalized = this.normalizeName(name);
		if (!normalized.ok) {
			this.logger.error('backend', 'store.delete.failed', {
				name,
				error: normalized.message,
			});
			return normalized;
		}

		const filePath = path.join(this.directory, `${normalized.value}.json`);
		try {
			await unlink(filePath);
			this.logger.info('backend', 'store.delete', {name: normalized.value});
			return {ok: true, value: normalized.value};
		} catch (error) {
			const message =
				hasErrorCode(error, 'ENOENT') || hasErrorCode(error, 'EISDIR')
					? `Workflow '${normalized.value}' was not found.`
					: toErrorMessage(error);
			this.logger.error('backend', 'store.delete.failed', {
				name: normalized.value,
				error: message,
			});
			return {ok: false, message};
		}
	}

	/**
	 Sets `is_run` for one named workflow, or for every stored workflow when `name` is omitted.
	 @param isRun New completion flag value.
	 @param name Optional workflow name (normalized before update).
	 @returns The updated workflow when `name` is given, or the number of workflows updated when omitted.
	 */
	async setRunStatus(isRun: boolean, name: string): Promise<Result<Workflow>>;
	async setRunStatus(isRun: boolean): Promise<Result<number>>;
	async setRunStatus(
		isRun: boolean,
		name?: string,
	): Promise<Result<Workflow | number>> {
		if (this.isWorkflowRunning()) {
			this.logger.error('backend', 'store.set_run_status.failed', {
				name: name ?? 'all',
				isRun,
				error: WORKFLOW_RUNNING_STORE_ERROR,
			});
			return {ok: false, message: WORKFLOW_RUNNING_STORE_ERROR};
		}

		const writeUpdated = async (
			workflow: Workflow,
		): Promise<Result<Workflow>> => {
			const filePath = path.join(this.directory, `${workflow.name}.json`);
			const temporaryFile = `${filePath}.${randomUUID()}.tmp`;
			const updated: Workflow = {
				...workflow,
				// eslint-disable-next-line @typescript-eslint/naming-convention
				is_run: isRun,
			};
			try {
				await writeFile(
					temporaryFile,
					`${JSON.stringify(updated, null, 2)}\n`,
					{
						flag: 'wx',
					},
				);
				await rename(temporaryFile, filePath);
				return {ok: true, value: updated};
			} catch (error) {
				await rm(temporaryFile, {force: true}).catch(() => {
					// Best-effort cleanup.
				});
				return {ok: false, message: toErrorMessage(error)};
			}
		};

		if (name !== undefined) {
			const normalized = this.normalizeName(name);
			if (!normalized.ok) {
				this.logger.error('backend', 'store.set_run_status.failed', {
					name,
					isRun,
					error: normalized.message,
				});
				return normalized;
			}

			const current = await this.readFile(normalized.value);
			if (!current.ok) {
				this.logger.error('backend', 'store.set_run_status.failed', {
					name: normalized.value,
					isRun,
					error: current.message,
				});
				return current;
			}

			if (current.value.is_run === isRun) {
				this.logger.info('backend', 'store.set_run_status', {
					name: normalized.value,
					isRun,
					changed: false,
				});
				return current;
			}

			const updated = await writeUpdated(current.value);
			if (updated.ok) {
				this.logger.info('backend', 'store.set_run_status', {
					name: normalized.value,
					isRun,
					changed: true,
				});
			} else {
				this.logger.error('backend', 'store.set_run_status.failed', {
					name: normalized.value,
					isRun,
					error: updated.message,
				});
			}

			return updated;
		}

		let entries: string[];
		try {
			entries = await readdir(this.directory);
		} catch (error) {
			if (hasErrorCode(error, 'ENOENT')) {
				this.logger.info('backend', 'store.set_run_status', {
					name: 'all',
					isRun,
					updatedCount: 0,
				});
				return {ok: true, value: 0};
			}

			const message = toErrorMessage(error);
			this.logger.error('backend', 'store.set_run_status.failed', {
				name: 'all',
				isRun,
				error: message,
			});
			return {ok: false, message};
		}

		const names = entries
			.filter(entry => entry.endsWith('.json'))
			.map(entry => path.basename(entry, '.json'))
			.toSorted();

		let updatedCount = 0;
		let firstError: string | undefined;
		for (const workflowName of names) {
			// eslint-disable-next-line no-await-in-loop -- Sequential update preserves deterministic first-error reporting.
			const current = await this.readFile(workflowName);
			if (!current.ok) {
				firstError ??= current.message;
				continue;
			}

			if (current.value.is_run === isRun) {
				continue;
			}

			// eslint-disable-next-line no-await-in-loop -- Sequential update preserves deterministic first-error reporting.
			const updated = await writeUpdated(current.value);
			if (updated.ok) {
				updatedCount += 1;
			} else {
				firstError ??= updated.message;
			}
		}

		if (firstError !== undefined) {
			this.logger.error('backend', 'store.set_run_status.failed', {
				name: 'all',
				isRun,
				updatedCount,
				error: firstError,
			});
			return {ok: false, message: firstError};
		}

		this.logger.info('backend', 'store.set_run_status', {
			name: 'all',
			isRun,
			updatedCount,
		});
		return {ok: true, value: updatedCount};
	}
}
