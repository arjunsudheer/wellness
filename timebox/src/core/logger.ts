import {homedir} from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {Logger, type ILogObj} from 'tslog';
import {fileTransport, type FileTransport} from 'tslog/transports/file';

export const LOG_FILE_NAMES = {
	info: 'info.log',
	error: 'error.log',
} as const;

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
Returns a `fileTransport` filtered to one exact level since `fileTransport` only supports `minLevel`.
*/
function createLevelFileTransport(
	filePath: string,
	levelName: 'INFO' | 'ERROR',
): FileTransport<ILogObj> {
	const transport = fileTransport<ILogObj>({
		path: filePath,
		name: `timebox-${levelName.toLowerCase()}`,
		minLevel: levelName,
		format: 'json',
		onError() {
			// Default onError prints to stderr, which corrupts the alternate-screen TUI.
		},
	});
	return {
		...transport,
		write(record, line): void | Promise<void> {
			return record['_logMeta']?.logLevelName === levelName
				? transport.write(record, line)
				: undefined;
		},
	};
}

/**
 Creates a `tslog` file logger writing structured JSON lines to `info.log` and `error.log`.
 Files are opened lazily on first write and stdout/stderr remain untouched for the TUI.
 @param directory Target log directory (defaults to `defaultLogsDirectory()`).
 @returns Configured `tslog` `Logger` instance.
 */
export function createFileLogger(
	directory: string = defaultLogsDirectory(),
): Logger<ILogObj> {
	const logger = new Logger<ILogObj>({
		type: 'hidden',
		minLevel: 'INFO',
		stack: {capture: 'off'},
	});
	logger.attachTransport(
		createLevelFileTransport(path.join(directory, LOG_FILE_NAMES.info), 'INFO'),
	);
	logger.attachTransport(
		createLevelFileTransport(
			path.join(directory, LOG_FILE_NAMES.error),
			'ERROR',
		),
	);
	return logger;
}
