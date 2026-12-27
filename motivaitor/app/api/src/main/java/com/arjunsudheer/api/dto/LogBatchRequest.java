package com.arjunsudheer.api.dto;

import java.util.List;

/**
 * Batch of structured log entries sent from the frontend or sandboxed agent.
 *
 * @param entries log entries to persist in the shared log file
 */
public record LogBatchRequest(List<LogEntry> entries) {

    /**
     * Single structured log event submitted to {@code POST /logs}.
     *
     * @param source    originating component ({@code "frontend"} or {@code "agent"})
     * @param level     severity level ({@code "DEBUG"}, {@code "INFO"}, {@code "WARN"}, or {@code "ERROR"})
     * @param logger    logical logger or module name
     * @param event     optional short event identifier (e.g. {@code "tool.call.response"})
     * @param message   human-readable log message
     * @param sessionId optional chat/browser session identifier
     * @param traceId   optional correlation identifier spanning web, api, and agent
     * @param timestamp optional ISO-8601 client timestamp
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
