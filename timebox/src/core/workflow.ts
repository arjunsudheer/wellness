import {z} from 'zod';
import {failure, success, type Result} from './result.js';

export const NORMALIZED_NAME_PATTERN = /^[0-9a-z]+(?:-[0-9a-z]+)*$/v;
export const NORMALIZED_NAME_ERROR =
	'Workflow name must use lowercase letters, numbers, and single hyphens between words.';

/**
 Converts a workflow name to its canonical lowercase, hyphenated form.
 @param name User-entered workflow name.
 @returns Canonical name or a message when its characters or hyphen placement are invalid.
 */
export function normalize(name: string): Result<string> {
	const normalized = name.trim().toLowerCase().replaceAll(/\s+/gv, '-');
	return NORMALIZED_NAME_PATTERN.test(normalized)
		? success(normalized)
		: failure(NORMALIZED_NAME_ERROR);
}

/**
Creates a Zod schema for a non-empty list of strings with user-facing item errors.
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
 Validates user-provided fields for a new workflow.
 @param value Untrusted value supplied by a prompt or tool call.
 @returns Normalized workflow input, or a message for the first invalid field.
 */
export function validateWorkflowInput(value: unknown): Result<WorkflowInput> {
	const parsed = workflowInputSchema.safeParse(value);
	return parsed.success
		? success(parsed.data)
		: failure(formatZodIssue(parsed.error, 'workflow input'));
}

/**
 Validates one persisted current-schema workflow object.
 @param value Parsed JSON value read from disk.
 @returns Validated workflow, or a message describing its schema error.
 */
export function validateWorkflow(value: unknown): Result<Workflow> {
	const parsed = workflowSchema.safeParse(value);
	return parsed.success
		? success(parsed.data)
		: failure(formatZodIssue(parsed.error, 'workflow'));
}
