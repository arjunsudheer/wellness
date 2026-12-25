import type {Writable} from 'node:stream';

/** Messages sent from the trusted host TUI to the sandboxed agent worker over stdin. */
export type HostToWorkerMessage =
	| {type: 'chat'; id: string; message: string}
	| {type: 'reset'; id: string}
	| {type: 'tool_result'; id: string; ok: boolean; result: string};

/** Messages sent from the sandboxed agent worker back to the trusted host TUI over stdout. */
export type WorkerToHostMessage =
	| {type: 'tool_call'; id: string; name: string; args: Record<string, unknown>}
	| {type: 'response'; id: string; ok: boolean; text: string}
	| {type: 'reset_done'; id: string};

/** Writes one newline-delimited JSON protocol frame to a stream. */
export function writeProtocolMessage(
	stream: Writable,
	message: HostToWorkerMessage | WorkerToHostMessage,
): void {
	if (!stream.destroyed && stream.writable) {
		stream.write(`${JSON.stringify(message)}\n`);
	}
}

/** Validates and parses one line received from the host process. */
export function parseHostMessage(line: string): HostToWorkerMessage | undefined {
	const parsed = parseRecord(line);
	if (!parsed || typeof parsed['id'] !== 'string') return undefined;

	if (parsed['type'] === 'chat' && typeof parsed['message'] === 'string') {
		return {type: 'chat', id: parsed['id'], message: parsed['message']};
	}
	if (parsed['type'] === 'reset') {
		return {type: 'reset', id: parsed['id']};
	}
	if (
		parsed['type'] === 'tool_result'
		&& typeof parsed['ok'] === 'boolean'
		&& typeof parsed['result'] === 'string'
	) {
		return {
			type: 'tool_result',
			id: parsed['id'],
			ok: parsed['ok'],
			result: parsed['result'],
		};
	}

	return undefined;
}

/** Validates and parses one line received from the sandboxed worker process. */
export function parseWorkerMessage(line: string): WorkerToHostMessage | undefined {
	const parsed = parseRecord(line);
	if (!parsed || typeof parsed['id'] !== 'string') return undefined;

	if (
		parsed['type'] === 'tool_call'
		&& typeof parsed['name'] === 'string'
		&& isRecord(parsed['args'])
	) {
		return {
			type: 'tool_call',
			id: parsed['id'],
			name: parsed['name'],
			args: parsed['args'],
		};
	}
	if (
		parsed['type'] === 'response'
		&& typeof parsed['ok'] === 'boolean'
		&& typeof parsed['text'] === 'string'
	) {
		return {
			type: 'response',
			id: parsed['id'],
			ok: parsed['ok'],
			text: parsed['text'],
		};
	}
	if (parsed['type'] === 'reset_done') {
		return {type: 'reset_done', id: parsed['id']};
	}

	return undefined;
}

/** Parses a JSON object line without throwing on malformed input. */
function parseRecord(line: string): Record<string, unknown> | undefined {
	const trimmed = line.trim();
	if (!trimmed) return undefined;
	try {
		const value: unknown = JSON.parse(trimmed);
		return isRecord(value) ? value : undefined;
	} catch {
		return undefined;
	}
}

/** Narrows an unknown value to a plain non-array object. */
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
