export type Workflow = {
	schema_version: 1;
	id: string;
	name: string;
	duration_minutes: number;
	apps: string[];
	web_urls: string[];
	files: string[];
};

export type WorkflowInput = {
	name: string;
	durationMinutes: number;
	apps: string[];
	webUrls: string[];
	files: string[];
};

export type WorkflowAction =
	| {type: 'open_app'; app: string}
	| {type: 'open_url'; url: string}
	| {type: 'open_file'; path: string};

export function validateWorkflowInput(value: unknown): WorkflowInput {
	if (!isRecord(value)) {
		throw new TypeError('Workflow input must be an object.');
	}
	assertAllowedKeys(
		value,
		['name', 'durationMinutes', 'apps', 'webUrls', 'files'],
		'workflow input',
	);

	const durationMinutes = value['durationMinutes'];
	if (
		typeof durationMinutes !== 'number' ||
		!Number.isInteger(durationMinutes) ||
		durationMinutes <= 0
	) {
		throw new TypeError(
			'Workflow time must be a positive whole number of minutes.',
		);
	}

	return {
		name: requiredString(value['name'], 'workflow name'),
		durationMinutes,
		apps: stringList(value['apps'], 'apps'),
		webUrls: stringList(value['webUrls'], 'web URLs'),
		files: stringList(value['files'], 'files'),
	};
}

export function validateWorkflow(value: unknown): Workflow {
	if (!isRecord(value) || value['schema_version'] !== 1) {
		throw new TypeError('Workflow must use schema_version 1.');
	}
	assertAllowedKeys(
		value,
		[
			'schema_version',
			'id',
			'name',
			'duration_minutes',
			'apps',
			'web_urls',
			'files',
		],
		'workflow',
	);

	const input = validateWorkflowInput({
		name: value['name'],
		durationMinutes: value['duration_minutes'],
		apps: value['apps'],
		webUrls: value['web_urls'],
		files: value['files'],
	});

	return {
		schema_version: 1,
		id: requiredString(value['id'], 'workflow id'),
		name: input.name,
		duration_minutes: input.durationMinutes,
		apps: input.apps,
		web_urls: input.webUrls,
		files: input.files,
	};
}

export function createId(name: string): string {
	const id = name
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');
	if (!id) {
		throw new TypeError('Name must contain at least one letter or number.');
	}

	return id;
}

function stringList(value: unknown, label: string): string[] {
	if (!Array.isArray(value)) {
		throw new TypeError(`${label} must be a list of strings.`);
	}

	return value.map((item, index) =>
		requiredString(item, `${label} item ${index + 1}`),
	);
}

function requiredString(value: unknown, label: string): string {
	if (typeof value !== 'string' || value.trim().length === 0) {
		throw new TypeError(`${label} must be a non-empty string.`);
	}

	return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertAllowedKeys(
	value: Record<string, unknown>,
	required: string[],
	label: string,
): void {
	const allowed = new Set(required);
	const unknown = Object.keys(value).find(key => !allowed.has(key));
	if (unknown) {
		throw new TypeError(`${label} contains unsupported field '${unknown}'.`);
	}
}
