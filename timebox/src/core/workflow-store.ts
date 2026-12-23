import {
	mkdir,
	readFile,
	readdir,
	rename,
	rm,
	writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {
	createId,
	validateWorkflow,
	validateWorkflowInput,
	type Workflow,
} from './workflow.js';

/** Persists validated workflow JSON files in one directory. */
export class WorkflowStore {
	constructor(private readonly directory: string) {}

	async list(): Promise<Workflow[]> {
		await mkdir(this.directory, {recursive: true});
		const names = (await readdir(this.directory))
			.filter(name => name.endsWith('.json'))
			.sort();
		return Promise.all(
			names.map(async name => this.read(path.basename(name, '.json'))),
		);
	}

	async read(id: string): Promise<Workflow> {
		const file = this.filePath(id);
		let contents: string;
		try {
			contents = await readFile(file, 'utf8');
		} catch (error) {
			if (isMissingFile(error)) {
				throw new Error(`Workflow '${id}' was not found.`);
			}

			throw error;
		}

		let parsed: unknown;
		try {
			parsed = JSON.parse(contents);
		} catch {
			throw new TypeError(`Workflow '${id}' contains invalid JSON.`);
		}

		const workflow = validateWorkflow(parsed);
		if (workflow.id !== id) {
			throw new TypeError(
				`Workflow file '${id}.json' contains a different workflow id.`,
			);
		}

		return workflow;
	}

	async create(value: unknown): Promise<Workflow> {
		const input = validateWorkflowInput(value);
		const workflow: Workflow = {
			schema_version: 1,
			id: createId(input.name),
			name: input.name.trim(),
			duration_minutes: input.durationMinutes,
			apps: input.apps,
			web_urls: input.webUrls,
			files: input.files,
		};

		await mkdir(this.directory, {recursive: true});
		const file = this.filePath(workflow.id);
		try {
			await writeFile(file, `${JSON.stringify(workflow, null, 2)}\n`, {
				flag: 'wx',
			});
		} catch (error) {
			if (isAlreadyExists(error)) {
				throw new Error(`Workflow '${workflow.id}' already exists.`);
			}

			throw error;
		}

		return workflow;
	}

	async update(id: string, value: unknown): Promise<Workflow> {
		await this.read(id);
		const input = validateWorkflowInput(value);
		const updated = validateWorkflow({
			schema_version: 1,
			id,
			name: input.name.trim(),
			duration_minutes: input.durationMinutes,
			apps: input.apps,
			web_urls: input.webUrls,
			files: input.files,
		});

		const file = this.filePath(id);
		const temporaryFile = `${file}.${randomUUID()}.tmp`;
		await writeFile(temporaryFile, `${JSON.stringify(updated, null, 2)}\n`, {
			flag: 'wx',
		});
		await rename(temporaryFile, file);
		return updated;
	}

	async delete(id: string): Promise<void> {
		await this.read(id);
		await rm(this.filePath(id));
	}

	private filePath(id: string): string {
		if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
			throw new TypeError(
				'Workflow id must contain lowercase letters, numbers, and hyphens.',
			);
		}

		return path.join(this.directory, `${id}.json`);
	}
}

function isMissingFile(error: unknown): error is NodeJS.ErrnoException {
	return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function isAlreadyExists(error: unknown): error is NodeJS.ErrnoException {
	return error instanceof Error && 'code' in error && error.code === 'EEXIST';
}
