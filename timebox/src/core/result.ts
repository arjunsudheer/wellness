export type Result<T> =
	| {ok: true; value: T}
	| {ok: false; message: string};

/**
 * Creates a successful result containing the supplied value.
 * @param value Value returned to the caller.
 * @returns A successful result carrying `value`.
 */
export function success<T>(value: T): Result<T> {
	return {ok: true, value};
}

/**
 * Creates a failed result with a message intended for the caller or user.
 * @param message Explanation suitable for display or further handling.
 * @returns A failed result carrying `message`.
 */
export function failure<T = never>(message: string): Result<T> {
	return {ok: false, message};
}

/**
 * Converts an unknown thrown value into a readable message string.
 * @param error Caught error or arbitrary thrown value.
 * @returns The error's message, or its string representation.
 */
export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
