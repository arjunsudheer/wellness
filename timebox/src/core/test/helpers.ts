import {mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {Result, Workflow, WorkflowInput} from '../workflow-store.js';

/**
Returns a successful result value and fails the test if the result is an error.
*/
export function expectValue<T>(result: Result<T>): T {
	if (!result.ok) {
		throw new Error(result.message);
	}

	return result.value;
}

/**
Runs a test callback with a temporary directory and removes it afterward.
*/
export async function withTemporaryDirectory<T>(
	run: (directory: string) => Promise<T>,
): Promise<T> {
	const directory = await mkdtemp(path.join(os.tmpdir(), 'timebox-test-'));
	try {
		return await run(directory);
	} finally {
		await rm(directory, {recursive: true, force: true});
	}
}

/**
Builds a minimal valid workflow input for command tests.
*/
export function workflowInput(
	name: string,
	overrides: Partial<WorkflowInput> = {},
): WorkflowInput {
	return {
		name,
		durationMinutes: 25,
		apps: [],
		webUrls: [],
		files: [],
		...overrides,
	};
}

/**
Parses newline-delimited JSON log entries emitted by `tslog`.
*/
export function parseJsonLines(text: string): Array<Record<string, unknown>> {
	return text
		.trim()
		.split('\n')
		.filter(line => line.length > 0)
		.map(line => JSON.parse(line) as Record<string, unknown>);
}

/**
Builds a minimal valid persisted workflow for execution and display tests.
*/
export function workflow(overrides: Partial<Workflow> = {}): Workflow {
	/* eslint-disable @typescript-eslint/naming-convention -- Persisted workflow JSON schema keys. */
	return {
		schema_version: 1,
		name: 'deep-work',
		duration_minutes: 25,
		apps: [],
		web_urls: [],
		files: [],
		is_run: false,
		...overrides,
	};
	/* eslint-enable @typescript-eslint/naming-convention */
}
