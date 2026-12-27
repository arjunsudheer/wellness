package com.arjunsudheer.agent.dto;

import java.util.List;

/**
 * Batch of structured log/trace entries shipped to the core API's {@code POST /logs} endpoint.
 *
 * @param entries trace entries to persist
 */
public record LogBatchRequest(List<LogEntry> entries) {

    /**
     * Single structured agent trace entry.
     *
     * @param source    always {@code "agent"}
     * @param level     severity level ({@code "DEBUG"}, {@code "INFO"}, {@code "WARN"}, or {@code "ERROR"})
     * @param logger    logical logger name
     * @param event     short trace event identifier
     * @param message   concise human-readable trace message
     * @param sessionId conversation session identifier
     * @param traceId   correlation identifier matching the originating API request
     * @param timestamp ISO-8601 timestamp
     */
    public record LogEntry(
            String source,
            String level,
            String logger,
            String event,
            String message,
            String sessionId,
            String traceId,
            String timestamp) {}
}
