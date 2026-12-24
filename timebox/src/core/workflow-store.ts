import {
	access,
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	stat,
	writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {failure, success, type Result} from './result.js';
import {
	validateWorkflow,
	validateWorkflowInput,
	validateWorkflowUpdateInput,
	type Workflow,
} from './workflow.js';

/** Stores current-schema workflows as JSON files named after their normalized names. */
export class WorkflowStore {
	private readonly directory: string;

	/** @param directory Directory where normalized workflow-name JSON files are stored. */
	constructor(directory: string) {
		this.directory = directory;
	}

	/** @returns Sorted names of `.json` files without loading their contents. */
	async listNames(): Promise<Result<string[]>> {
		try {
			await mkdir(this.directory, {recursive: true});
			const names = (await readdir(this.directory))
				.filter(name => name.endsWith('.json'))
				.map(name => path.basename(name, '.json'))
				.sort();
			return success(names);
		} catch (error) {
			return failure(errorMessage(error));
		}
	}

	/**
	 * Reads and validates one current-schema workflow.
	 * @param name Exact normalized workflow name and filename stem.
	 * @returns The validated workflow, or a message for an invalid name, missing file, malformed JSON, or invalid schema.
	 */
	async read(name: string): Promise<Result<Workflow>> {
		const file = this.validateWorkflowPath(name);
		if (!file.ok) return file;

		let contents: string;
		try {
			contents = await readFile(file.value, 'utf8');
		} catch (error) {
			return failure(isMissingFile(error) ? `Workflow '${name}' was not found.` : errorMessage(error));
		}

		let parsed: unknown;
		try {
			parsed = JSON.parse(contents);
		} catch {
			return failure(`Workflow '${name}' contains invalid JSON.`);
		}

		const workflow = validateWorkflow(parsed);
		if (!workflow.ok) return workflow;
		if (workflow.value.name !== name) {
			return failure(`Workflow file '${name}.json' must contain matching normalized name '${name}'.`);
		}
		return workflow;
	}

	/**
	 * Validates and exclusively creates a workflow file.
	 * @param value Unknown input checked against the workflow-create schema.
	 * @returns The created workflow, or a validation, duplicate, or filesystem message.
	 */
	async create(value: unknown): Promise<Result<Workflow>> {
		const input = validateWorkflowInput(value);
		if (!input.ok) return input;
		const workflow: Workflow = {
			schema_version: 1,
			name: input.value.name,
			duration_minutes: input.value.durationMinutes,
			apps: input.value.apps,
			web_urls: input.value.webUrls,
			files: input.value.files,
		};
		const file = this.validateWorkflowPath(workflow.name);
		if (!file.ok) return file;

		try {
			await mkdir(this.directory, {recursive: true});
			await writeFile(file.value, `${JSON.stringify(workflow, null, 2)}\n`, {flag: 'wx'});
			return success(workflow);
		} catch (error) {
			return failure(isAlreadyExists(error) ? `Workflow '${workflow.name}' already exists.` : errorMessage(error));
		}
	}

	/**
	 * Updates editable fields while preserving the workflow's name.
	 * @param name Exact normalized workflow name.
	 * @param value Unknown input checked against the edit schema.
	 * @returns The updated workflow, or a validation, lookup, or filesystem message.
	 */
	async update(name: string, value: unknown): Promise<Result<Workflow>> {
		const current = await this.read(name);
		if (!current.ok) return current;
		const input = validateWorkflowUpdateInput(value);
		if (!input.ok) return input;
		const updated: Workflow = {
			schema_version: 1,
			name: current.value.name,
			duration_minutes: input.value.durationMinutes,
			apps: input.value.apps,
			web_urls: input.value.webUrls,
			files: input.value.files,
		};
		const file = this.validateWorkflowPath(name);
		if (!file.ok) return file;
		const temporaryFile = `${file.value}.${randomUUID()}.tmp`;
		try {
			await writeFile(temporaryFile, `${JSON.stringify(updated, null, 2)}\n`, {flag: 'wx'});
			await rename(temporaryFile, file.value);
			return success(updated);
		} catch (error) {
			await rm(temporaryFile, {force: true});
			return failure(errorMessage(error));
		}
	}

	/**
	 * Checks for a file with the given normalized workflow name.
	 * @param name Exact normalized workflow name.
	 * @returns `true` when the workflow file exists, `false` when it does not, or a filesystem message.
	 */
	async exists(name: string): Promise<Result<boolean>> {
		const file = this.validateWorkflowPath(name);
		if (!file.ok) return file;
		try {
			await access(file.value);
			return success(true);
		} catch (error) {
			if (isMissingFile(error)) return success(false);
			return failure(errorMessage(error));
		}
	}

	/**
	 * Deletes an existing workflow file without reading or validating its contents.
	 * @param name Exact normalized workflow name.
	 * @returns Success after removal, or a message if the name is invalid, missing, or cannot be removed.
	 */
	async delete(name: string): Promise<Result<void>> {
		const file = this.validateWorkflowPath(name);
		if (!file.ok) return file;
		try {
			const info = await stat(file.value);
			if (!info.isFile()) return failure(`Workflow '${name}' was not found.`);
		} catch (error) {
			return failure(isMissingFile(error) ? `Workflow '${name}' was not found.` : errorMessage(error));
		}

		try {
			await rm(file.value);
			return success(undefined);
		} catch (error) {
			return failure(isMissingFile(error) ? `Workflow '${name}' was not found.` : errorMessage(error));
		}
	}

	/** Validates a normalized name and builds its workflow-file path. */
	private validateWorkflowPath(name: string): Result<string> {
		if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
			return failure('Workflow name must contain lowercase letters, numbers, and hyphens.');
		}
		return success(path.join(this.directory, `${name}.json`));
	}
}

/** Checks whether a filesystem failure represents a missing path. */
function isMissingFile(error: unknown): boolean {
	return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/** Checks whether exclusive file creation failed because the file exists. */
function isAlreadyExists(error: unknown): boolean {
	return error instanceof Error && 'code' in error && error.code === 'EEXIST';
}

/** Converts an unknown filesystem error to a readable result message. */
function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
