package com.arjunsudheer.api;

/**
 * Signals an unavailable or disabled upstream dependency mapped to HTTP {@code 503 Service Unavailable}.
 */
public class ServiceUnavailableException extends RuntimeException {

    private static final long serialVersionUID = 1L;

    /**
     * Creates a new service-unavailable exception with a cleaned user-facing message.
     *
     * @param message description of why the dependency cannot fulfill the request
     */
    public ServiceUnavailableException(String message) {
        super(message);
    }
}
