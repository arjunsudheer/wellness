package com.arjunsudheer.api;

/**
 * Signals a missing resource that should map to HTTP {@code 404 Not Found}.
 */
public class NotFoundException extends RuntimeException {

    private static final long serialVersionUID = 1L;

    /**
     * Creates a new not-found exception with a user-facing message.
     *
     * @param message description of the missing resource
     */
    public NotFoundException(String message) {
        super(message);
    }
}
