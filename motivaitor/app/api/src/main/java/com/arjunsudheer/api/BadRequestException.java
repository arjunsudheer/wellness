package com.arjunsudheer.api;

/**
 * Signals invalid client input that should map to HTTP {@code 400 Bad Request}.
 */
public class BadRequestException extends RuntimeException {

    private static final long serialVersionUID = 1L;

    /**
     * Creates a new bad-request exception with a user-facing message.
     *
     * @param message description of the validation error
     */
    public BadRequestException(String message) {
        super(message);
    }
}
