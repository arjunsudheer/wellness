package com.arjunsudheer.api;

/**
 * Signals a uniqueness or state conflict that should map to HTTP {@code 409 Conflict}.
 */
public class ConflictException extends RuntimeException {

    private static final long serialVersionUID = 1L;

    /**
     * Creates a new conflict exception with a user-facing message.
     *
     * @param message description of the conflicting resource state
     */
    public ConflictException(String message) {
        super(message);
    }
}
