import {randomBytes} from 'node:crypto';
import {appendFileSync, mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import path from 'node:path';
import process from 'node:process';

export const LOG_FILE_NAMES = {
	info: 'info.log',
	error: 'error.log',
	traces: 'traces.log',
} as const;

export type LogSource = 'frontend' | 'backend' | 'agent';

export type LogLevel = 'info' | 'error';

export type LogFields = Readonly<Record<string, unknown>>;

export type AgentTraceEvent = {
	traceId: string;
	event: string;
	level?: LogLevel;
	fields?: LogFields;
};

export type TimeboxLogger = {
	/**
	Records an informational event in `info.log`.
	*/
	info: (source: LogSource, event: string, fields?: LogFields) => void;
	/**
	Records an error event in `error.log`.
	*/
	error: (source: LogSource, event: string, fields?: LogFields) => void;
	/**
	Records a detailed agent trace event in `traces.log`.
	*/
	trace: (event: AgentTraceEvent) => void;
};

const DEFAULT_MAX_VALUE_LENGTH = 400;

/**
 Returns the configured log directory, or `~/.timebox/logs` by default.
 @param environment Environment mapping to inspect for `TIMEBOX_LOG_DIR`.
 @returns Absolute path to the logs directory.
 */
export function defaultLogsDirectory(
	environment: NodeJS.ProcessEnv = process.env,
): string {
	const customDirectory = environment['TIMEBOX_LOG_DIR']?.trim();
	return customDirectory === undefined || customDirectory === ''
		? path.join(homedir(), '.timebox', 'logs')
		: customDirectory;
}

/**
 Generates a short random hex trace identifier for correlating one agent invocation.
 @returns 12-character lowercase hex string.
 */
export function createTraceId(): string {
	return randomBytes(6).toString('hex');
}

/**
 Collapses whitespace and truncates long values so every log entry remains a single bounded line.
 @param value Text to sanitize and bound.
 @param maxLength Maximum retained character count before appending `...(truncated)`.
 @returns Single-line sanitized preview.
 */
export function truncateForLog(
	value: string,
	maxLength: number = DEFAULT_MAX_VALUE_LENGTH,
): string {
	const normalized = value.replaceAll(/\s+/gv, ' ').trim();
	return normalized.length > maxLength
		? `${normalized.slice(0, maxLength)}...(truncated)`
		: normalized;
}

/**
Formats one field value into a compact single-line `key=value` token.
*/
function formatFieldValue(value: unknown): string {
	if (typeof value === 'string') {
		const sanitized = truncateForLog(value);
		return /\s|=/v.test(sanitized) ? JSON.stringify(sanitized) : sanitized;
	}

	if (
		typeof value === 'number' ||
		typeof value === 'boolean' ||
		value === null
	) {
		return String(value);
	}

	try {
		return truncateForLog(JSON.stringify(value) ?? '[unserializable]');
	} catch {
		return '[unserializable]';
	}
}

/**
Formats structured key/value fields into a space-delimited suffix.
*/
function formatFields(fields?: LogFields): string {
	if (!fields) {
		return '';
	}

	const parts: string[] = [];
	for (const [key, value] of Object.entries(fields)) {
		if (value === undefined) {
			continue;
		}

		parts.push(`${key}=${formatFieldValue(value)}`);
	}

	return parts.join(' ');
}

/**
 Formats a single structured log line matching `<ISO> <LEVEL> [<source>] <event>[ - <fields>]`.
 @param level Severity label (`info` or `error`).
 @param source Subsystem emitting the log entry.
 @param event Event name or trace prefix.
 @param fields Optional structured key/value metadata.
 @param timestamp Optional ISO timestamp override for deterministic tests.
 @returns Single-line formatted log entry without trailing newline.
 */
export function formatLogLine(
	level: LogLevel,
	source: LogSource,
	event: string,
	fields?: LogFields,
	timestamp: string = new Date().toISOString(),
): string {
	const paddedLevel = level === 'info' ? 'INFO ' : 'ERROR';
	const fieldSuffix = formatFields(fields);
	const body = fieldSuffix.length > 0 ? `${event} - ${fieldSuffix}` : event;
	return `${timestamp} ${paddedLevel} [${source}] ${body}`;
}

/**
 Returns a logger that discards all entries (used as the default in libraries and unit tests).
 @returns Silent `TimeboxLogger` instance.
 */
export function createNoopLogger(): TimeboxLogger {
	const noop = () => {
		// Intentionally empty.
	};

	return {
		info: noop,
		error: noop,
		trace: noop,
	};
}

/**
 Creates a file-backed logger that writes to three separate files inside `directory`:
 `info.log`, `error.log`, and `traces.log`. All filesystem errors are swallowed so logging
 never crashes the application or corrupts the terminal UI.
 @param directory Target log directory (defaults to `defaultLogsDirectory()`).
 @returns File-backed `TimeboxLogger` instance.
 */
export function createFileLogger(
	directory: string = defaultLogsDirectory(),
): TimeboxLogger {
	const paths = {
		info: path.join(directory, LOG_FILE_NAMES.info),
		error: path.join(directory, LOG_FILE_NAMES.error),
		traces: path.join(directory, LOG_FILE_NAMES.traces),
	};

	let isInitialized = false;

	const ensureFiles = () => {
		if (isInitialized) {
			return;
		}

		mkdirSync(directory, {recursive: true});
		appendFileSync(paths.info, '', 'utf8');
		appendFileSync(paths.error, '', 'utf8');
		appendFileSync(paths.traces, '', 'utf8');
		isInitialized = true;
	};

	const writeLine = (filePath: string, line: string) => {
		try {
			ensureFiles();
			appendFileSync(filePath, `${line}\n`, 'utf8');
		} catch {
			// Logging must never crash the app or write over the alternate-screen TUI.
		}
	};

	try {
		ensureFiles();
	} catch {
		// Defer silently; subsequent writes will retry without crashing.
	}

	return {
		info(source, event, fields) {
			writeLine(paths.info, formatLogLine('info', source, event, fields));
		},
		error(source, event, fields) {
			writeLine(paths.error, formatLogLine('error', source, event, fields));
		},
		trace({traceId, event, level = 'info', fields}) {
			const category = event.startsWith('prompt.')
				? 'agent.invocation'
				: 'agent.trace';
			writeLine(
				paths.traces,
				formatLogLine(
					level,
					'agent',
					`${category} [${traceId}] - ${event}`,
					fields,
				),
			);
		},
	};
}
