import {failure, success, type Result} from './result.js';

export type Workflow = {
	schema_version: 1;
	name: string;
	duration_minutes: number;
	apps: string[];
	web_urls: string[];
	files: string[];
	is_run: boolean;
};

export type WorkflowInput = {
	name: string;
	durationMinutes: number;
	apps: string[];
	webUrls: string[];
	files: string[];
};

export type WorkflowUpdateInput = Omit<WorkflowInput, 'name'>;

export type WorkflowAction =
	| {type: 'open_app'; app: string}
	| {type: 'open_url'; url: string}
	| {type: 'open_file'; path: string};

/**
 * Converts a workflow name to its canonical lowercase, hyphenated form.
 * @param name User-entered workflow name.
 * @returns Canonical name or a message when its characters or hyphen placement are invalid.
 */
export function normalize(name: string): Result<string> {
	const normalized = name.trim().toLowerCase().replace(/\s+/g, '-');
	if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized)) {
		return failure(
			'Workflow name must use lowercase letters, numbers, and single hyphens between words.',
		);
	}

	return success(normalized);
}

/**
 * Validates user-provided fields for a new workflow.
 * @param value Untrusted value supplied by a prompt or tool call.
 * @returns Normalized workflow input, or a message for the first invalid field.
 */
export function validateWorkflowInput(value: unknown): Result<WorkflowInput> {
	if (!isRecord(value)) return failure('Workflow input must be an object.');
	const keysResult = validateAllowedKeys(
		value,
		['name', 'durationMinutes', 'apps', 'webUrls', 'files'],
		'workflow input',
	);
	if (!keysResult.ok) return keysResult;

	const rawName = requiredString(value['name'], 'workflow name');
	if (!rawName.ok) return rawName;
	const name = normalize(rawName.value);
	if (!name.ok) return name;
	const duration = validateDuration(value['durationMinutes']);
	if (!duration.ok) return duration;
	const apps = validateStringList(value['apps'], 'apps');
	if (!apps.ok) return apps;
	const webUrls = validateStringList(value['webUrls'], 'web URLs');
	if (!webUrls.ok) return webUrls;
	const files = validateStringList(value['files'], 'files');
	if (!files.ok) return files;

	return success({
		name: name.value,
		durationMinutes: duration.value,
		apps: apps.value,
		webUrls: webUrls.value,
		files: files.value,
	});
}

/**
 * Validates editable fields; workflow names are intentionally excluded.
 * @param value Untrusted edit fields supplied by a prompt or tool call.
 * @returns Validated update fields, or a message for the first invalid field.
 */
export function validateWorkflowUpdateInput(value: unknown): Result<WorkflowUpdateInput> {
	if (!isRecord(value)) return failure('Workflow update input must be an object.');
	const keysResult = validateAllowedKeys(
		value,
		['durationMinutes', 'apps', 'webUrls', 'files'],
		'workflow update input',
	);
	if (!keysResult.ok) return keysResult;
	const duration = validateDuration(value['durationMinutes']);
	if (!duration.ok) return duration;
	const apps = validateStringList(value['apps'], 'apps');
	if (!apps.ok) return apps;
	const webUrls = validateStringList(value['webUrls'], 'web URLs');
	if (!webUrls.ok) return webUrls;
	const files = validateStringList(value['files'], 'files');
	if (!files.ok) return files;
	return success({durationMinutes: duration.value, apps: apps.value, webUrls: webUrls.value, files: files.value});
}

/**
 * Validates one persisted current-schema workflow object.
 * @param value Parsed JSON value read from disk.
 * @returns Validated workflow, or a message describing its schema error.
 */
export function validateWorkflow(value: unknown): Result<Workflow> {
	if (!isRecord(value) || value['schema_version'] !== 1) {
		return failure('Workflow must use schema_version 1.');
	}
	const keysResult = validateAllowedKeys(
		value,
		['schema_version', 'name', 'duration_minutes', 'apps', 'web_urls', 'files', 'is_run'],
		'workflow',
	);
	if (!keysResult.ok) return keysResult;
	const input = validateWorkflowInput({
		name: value['name'],
		durationMinutes: value['duration_minutes'],
		apps: value['apps'],
		webUrls: value['web_urls'],
		files: value['files'],
	});
	if (!input.ok) return input;
	if (input.value.name !== value['name']) {
		return failure('Stored workflow name must already be normalized.');
	}
	const isRun = value['is_run'] === undefined ? false : value['is_run'];
	if (typeof isRun !== 'boolean') {
		return failure('Workflow is_run must be a boolean.');
	}
	return success({
		schema_version: 1,
		name: input.value.name,
		duration_minutes: input.value.durationMinutes,
		apps: input.value.apps,
		web_urls: input.value.webUrls,
		files: input.value.files,
		is_run: isRun,
	});
}

/** Checks that a duration is a positive whole number of minutes. */
function validateDuration(value: unknown): Result<number> {
	if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
		return failure('Workflow time must be a positive whole number of minutes.');
	}
	return success(value);
}

/** Checks that a value is an array of non-empty strings. */
function validateStringList(value: unknown, label: string): Result<string[]> {
	if (!Array.isArray(value)) return failure(`${label} must be a list of strings.`);
	for (const [index, item] of value.entries()) {
		if (typeof item !== 'string' || item.trim().length === 0) {
			return failure(`${label} item ${index + 1} must be a non-empty string.`);
		}
	}
	return success(value);
}

/** Checks that a required field contains a non-empty string. */
function requiredString(value: unknown, label: string): Result<string> {
	if (typeof value !== 'string' || value.trim().length === 0) {
		return failure(`${label} must be a non-empty string.`);
	}
	return success(value);
}

/** Rejects object properties outside a schema's allowed key set. */
function validateAllowedKeys(
	value: Record<string, unknown>,
	allowedKeys: string[],
	label: string,
): Result<void> {
	const allowed = new Set(allowedKeys);
	const unknown = Object.keys(value).find(key => !allowed.has(key));
	return unknown
		? failure(`${label} contains unsupported field '${unknown}'.`)
		: success(undefined);
}

/** Narrows a non-null, non-array object to a record. */
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
