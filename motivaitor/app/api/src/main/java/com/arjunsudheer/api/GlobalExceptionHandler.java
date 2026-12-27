package com.arjunsudheer.api;

import java.util.Map;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

/**
 * Translates domain and request-parsing exceptions into consistent JSON {@code {"error": "..."}} responses.
 */
@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    /** Creates the global exception handler. */
    public GlobalExceptionHandler() {}

    /**
     * Maps {@link BadRequestException} to HTTP {@code 400 Bad Request}.
     *
     * @param ex validation exception thrown by controllers or services
     * @return JSON error response
     */
    @ExceptionHandler(BadRequestException.class)
    public ResponseEntity<Map<String, String>> handleBadRequest(BadRequestException ex) {
        return errorResponse(HttpStatus.BAD_REQUEST, ex.getMessage());
    }

    /**
     * Maps {@link NotFoundException} to HTTP {@code 404 Not Found}.
     *
     * @param ex missing-resource exception
     * @return JSON error response
     */
    @ExceptionHandler(NotFoundException.class)
    public ResponseEntity<Map<String, String>> handleNotFound(NotFoundException ex) {
        return errorResponse(HttpStatus.NOT_FOUND, ex.getMessage());
    }

    /**
     * Maps {@link ConflictException} to HTTP {@code 409 Conflict}.
     *
     * @param ex duplicate-key or state-conflict exception
     * @return JSON error response
     */
    @ExceptionHandler(ConflictException.class)
    public ResponseEntity<Map<String, String>> handleConflict(ConflictException ex) {
        return errorResponse(HttpStatus.CONFLICT, ex.getMessage());
    }

    /**
     * Maps {@link ServiceUnavailableException} to HTTP {@code 503 Service Unavailable}.
     *
     * @param ex upstream-unavailable exception
     * @return JSON error response
     */
    @ExceptionHandler(ServiceUnavailableException.class)
    public ResponseEntity<Map<String, String>> handleServiceUnavailable(ServiceUnavailableException ex) {
        return errorResponse(HttpStatus.SERVICE_UNAVAILABLE, ex.getMessage());
    }

    /**
     * Maps unreadable JSON bodies and mistyped query parameters to HTTP {@code 400 Bad Request}.
     *
     * @param ex Spring request-binding exception
     * @return JSON error response with a generic message that hides parser internals
     */
    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    public ResponseEntity<Map<String, String>> handleMalformedInput(Exception ex) {
        return errorResponse(HttpStatus.BAD_REQUEST, "Invalid request payload or parameter.");
    }

    // Centralize the response envelope so every API error shares the same JSON shape.
    private static ResponseEntity<Map<String, String>> errorResponse(HttpStatus status, String message) {
        if (status.is5xxServerError()) {
            log.warn("API error {}: {}", status.value(), message);
        } else {
            log.debug("API error {}: {}", status.value(), message);
        }
        return ResponseEntity.status(status).body(Map.of("error", message));
    }
}
