import {
	access,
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
import {randomUUID} from 'node:crypto';
import {errorMessage, failure, success, type Result} from './result.js';
import {
	NORMALIZED_NAME_ERROR,
	NORMALIZED_NAME_PATTERN,
	validateWorkflow,
	validateWorkflowInput,
	type Workflow,
} from './workflow.js';

/**
Returns the configured workflow storage directory, or `~/.timebox/workflows` by default.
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
Stores current-schema workflows as JSON files named after their normalized names.
*/
export class WorkflowStore {
	private readonly directory: string;

	/**
	 Creates a workflow store backed by the given directory.
	 @param directory Directory where normalized workflow-name JSON files are stored.
	 */
	constructor(directory: string) {
		this.directory = directory;
	}

	/**
	Atomically replaces a workflow JSON file via a temporary sibling file.
	*/
	private async writeWorkflow(
		filePath: string,
		workflow: Workflow,
	): Promise<Result<Workflow>> {
		const temporaryFile = `${filePath}.${randomUUID()}.tmp`;
		try {
			await writeFile(temporaryFile, `${JSON.stringify(workflow, null, 2)}\n`, {
				flag: 'wx',
			});
			await rename(temporaryFile, filePath);
			return success(workflow);
		} catch (error) {
			await rm(temporaryFile, {force: true}).catch(() => {
				// Best-effort cleanup.
			});
			return failure(errorMessage(error));
		}
	}

	/**
	Returns the filesystem path for an already-validated normalized workflow name.
	*/
	private workflowPath(name: string): string {
		return path.join(this.directory, `${name}.json`);
	}

	/**
	Validates a normalized name and builds its workflow-file path.
	*/
	private validateWorkflowPath(name: string): Result<string> {
		return NORMALIZED_NAME_PATTERN.test(name)
			? success(this.workflowPath(name))
			: failure(NORMALIZED_NAME_ERROR);
	}

	/**
	 Lists stored workflow names without reading file contents.
	 @returns Sorted names of `.json` files without loading contents or creating the directory.
	 */
	async listNames(): Promise<Result<string[]>> {
		try {
			const entries = await readdir(this.directory);
			const names = entries
				.filter(name => name.endsWith('.json'))
				.map(name => path.basename(name, '.json'))
				.toSorted();
			return success(names);
		} catch (error) {
			return hasErrorCode(error, 'ENOENT')
				? success([])
				: failure(errorMessage(error));
		}
	}

	/**
	 Reads and validates all stored workflows in sorted name order.
	 @returns Validated workflows, or the first listing, read, JSON, or schema error.
	 */
	async readAll(): Promise<Result<Workflow[]>> {
		const listed = await this.listNames();
		if (!listed.ok) {
			return listed;
		}

		const results = await Promise.all(
			listed.value.map(async name => this.read(name)),
		);
		const failed = results.find(result => !result.ok);
		return failed && !failed.ok
			? failed
			: success(results.flatMap(result => (result.ok ? [result.value] : [])));
	}

	/**
	 Reads and validates one current-schema workflow.
	 @param name Exact normalized workflow name and filename stem.
	 @returns The validated workflow, or a message for an invalid name, missing file, malformed JSON, or invalid schema.
	 */
	async read(name: string): Promise<Result<Workflow>> {
		const file = this.validateWorkflowPath(name);
		if (!file.ok) {
			return file;
		}

		let contents: string;
		try {
			contents = await readFile(file.value, 'utf8');
		} catch (error) {
			return failure(
				hasErrorCode(error, 'ENOENT')
					? `Workflow '${name}' was not found.`
					: errorMessage(error),
			);
		}

		let parsed: unknown;
		try {
			parsed = JSON.parse(contents);
		} catch {
			return failure(`Workflow '${name}' contains invalid JSON.`);
		}

		const workflow = validateWorkflow(parsed);
		if (!workflow.ok) {
			return workflow;
		}

		if (workflow.value.name !== name) {
			return failure(
				`Workflow file '${name}.json' must contain matching normalized name '${name}'.`,
			);
		}

		return workflow;
	}

	/**
	 Validates and exclusively creates a workflow file.
	 @param value Unknown input checked against the workflow-create schema.
	 @returns The created workflow, or a validation, duplicate, or filesystem message.
	 */
	async create(value: unknown): Promise<Result<Workflow>> {
		const input = validateWorkflowInput(value);
		if (!input.ok) {
			return input;
		}

		/* eslint-disable @typescript-eslint/naming-convention -- Persisted workflow JSON schema keys. */
		const workflow: Workflow = {
			schema_version: 1,
			name: input.value.name,
			duration_minutes: input.value.durationMinutes,
			apps: input.value.apps,
			web_urls: input.value.webUrls,
			files: input.value.files,
			is_run: false,
		};
		/* eslint-enable @typescript-eslint/naming-convention */

		try {
			await mkdir(this.directory, {recursive: true});
			await writeFile(
				this.workflowPath(workflow.name),
				`${JSON.stringify(workflow, null, 2)}\n`,
				{flag: 'wx'},
			);
			return success(workflow);
		} catch (error) {
			return failure(
				hasErrorCode(error, 'EEXIST')
					? `Workflow '${workflow.name}' already exists.`
					: errorMessage(error),
			);
		}
	}

	/**
	 Marks a workflow as run or not run for the current day.
	 @param name Exact normalized workflow name.
	 @param isRun New completion flag value.
	 @returns The updated workflow, or a lookup, validation, or filesystem message.
	 */
	async setRunStatus(name: string, isRun: boolean): Promise<Result<Workflow>> {
		const current = await this.read(name);
		if (!current.ok) {
			return current;
		}

		if (current.value.is_run === isRun) {
			return current;
		}

		return this.writeWorkflow(this.workflowPath(name), {
			...current.value,
			// eslint-disable-next-line @typescript-eslint/naming-convention
			is_run: isRun,
		});
	}

	/**
	 Resets `is_run` to `false` for every workflow that is currently marked run.
	 @returns The number of workflows reset, or the first error encountered.
	 */
	async resetAllRunStatus(): Promise<Result<number>> {
		const listed = await this.listNames();
		if (!listed.ok) {
			return listed;
		}

		let resetCount = 0;
		let firstError: string | undefined;
		for (const name of listed.value) {
			// eslint-disable-next-line no-await-in-loop -- Sequential reset preserves deterministic first-error reporting.
			const current = await this.read(name);
			if (!current.ok) {
				firstError ??= current.message;
				continue;
			}

			if (!current.value.is_run) {
				continue;
			}

			// eslint-disable-next-line no-await-in-loop -- Sequential reset preserves deterministic first-error reporting.
			const updated = await this.writeWorkflow(this.workflowPath(name), {
				...current.value,
				// eslint-disable-next-line @typescript-eslint/naming-convention
				is_run: false,
			});
			if (updated.ok) {
				resetCount++;
			} else {
				firstError ??= updated.message;
			}
		}

		return firstError === undefined ? success(resetCount) : failure(firstError);
	}

	/**
	 Checks for a file with the given normalized workflow name.
	 @param name Exact normalized workflow name.
	 @returns `true` when the workflow file exists, `false` when it does not, or a filesystem message.
	 */
	async exists(name: string): Promise<Result<boolean>> {
		const file = this.validateWorkflowPath(name);
		if (!file.ok) {
			return file;
		}

		try {
			await access(file.value);
			return success(true);
		} catch (error) {
			return hasErrorCode(error, 'ENOENT')
				? success(false)
				: failure(errorMessage(error));
		}
	}

	/**
	 Deletes an existing workflow file without reading or validating its contents.
	 @param name Exact normalized workflow name.
	 @returns Success after removal, or a message if the name is invalid, missing, or cannot be removed.
	 */
	async delete(name: string): Promise<Result<void>> {
		const file = this.validateWorkflowPath(name);
		if (!file.ok) {
			return file;
		}

		try {
			await unlink(file.value);
			return success(undefined);
		} catch (error) {
			return failure(
				hasErrorCode(error, 'ENOENT') || hasErrorCode(error, 'EISDIR')
					? `Workflow '${name}' was not found.`
					: errorMessage(error),
			);
		}
	}
}

/**
Checks whether a caught error carries a specific Node filesystem error code.
*/
function hasErrorCode(error: unknown, code: string): boolean {
	return error instanceof Error && 'code' in error && error.code === code;
}
