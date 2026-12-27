package com.arjunsudheer.api;

import java.util.List;
import java.util.Map;
import java.util.Set;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import com.arjunsudheer.api.dto.LogBatchRequest;
import com.arjunsudheer.api.dto.LogBatchRequest.LogEntry;

/**
 * Accepts structured log batches from the frontend and sandboxed agent and writes them
 * through the backend's unified Logback configuration into the shared log file.
 */
@RestController
public class LogIngestionController {

    static final int MAX_BATCH_SIZE = 50;
    private static final int MAX_MESSAGE_LENGTH = 4_000;
    private static final int MAX_META_LENGTH = 128;
    private static final Set<String> ALLOWED_SOURCES = Set.of("frontend", "agent");

    /** Creates the log ingestion controller. */
    public LogIngestionController() {}

    /**
     * Records up to {@value #MAX_BATCH_SIZE} sanitized log entries from {@code frontend} or {@code agent}.
     *
     * @param request batch of client or agent log entries
     * @return HTTP {@code 202 Accepted} with the count of accepted entries
     */
    @PostMapping("/logs")
    public ResponseEntity<Map<String, Integer>> ingest(@RequestBody(required = false) LogBatchRequest request) {
        if (request == null || request.entries() == null || request.entries().isEmpty()) {
            return ResponseEntity.accepted().body(Map.of("accepted", 0));
        }

        List<LogEntry> entries = request.entries();
        int limit = Math.min(entries.size(), MAX_BATCH_SIZE);
        int accepted = 0;

        String prevSource = MDC.get(RequestLoggingFilter.MDC_SOURCE);
        String prevTraceId = MDC.get(RequestLoggingFilter.MDC_TRACE_ID);
        String prevSessionId = MDC.get("sessionId");

        try {
            for (int i = 0; i < limit; i++) {
                LogEntry entry = entries.get(i);
                if (entry == null || entry.message() == null || entry.message().isBlank()) {
                    continue;
                }
                String source = sanitizeSource(entry.source());
                String loggerName = sanitizeLogger(entry.logger(), source);
                String traceId = sanitizeMeta(entry.traceId(), prevTraceId);
                String sessionId = sanitizeMeta(entry.sessionId(), null);
                String event = sanitizeMeta(entry.event(), null);
                String message = sanitizeText(entry.message(), MAX_MESSAGE_LENGTH);
                String formatted = (event == null) ? message : event + " - " + message;

                putOrRemove(RequestLoggingFilter.MDC_SOURCE, source);
                putOrRemove(RequestLoggingFilter.MDC_TRACE_ID, traceId);
                putOrRemove("sessionId", sessionId);

                Logger target = LoggerFactory.getLogger(loggerName);
                logAtLevel(target, entry.level(), formatted);
                accepted++;
            }
        } finally {
            putOrRemove(RequestLoggingFilter.MDC_SOURCE, prevSource);
            putOrRemove(RequestLoggingFilter.MDC_TRACE_ID, prevTraceId);
            putOrRemove("sessionId", prevSessionId);
        }

        return ResponseEntity.accepted().body(Map.of("accepted", accepted));
    }

    private static void logAtLevel(Logger target, String rawLevel, String message) {
        String level = rawLevel == null ? "INFO" : rawLevel.trim().toUpperCase();
        switch (level) {
            case "DEBUG" -> target.debug(message);
            case "WARN" -> target.warn(message);
            case "ERROR" -> target.error(message);
            default -> target.info(message);
        }
    }

    private static String sanitizeSource(String raw) {
        if (raw != null) {
            String normalized = raw.trim().toLowerCase();
            if (ALLOWED_SOURCES.contains(normalized)) {
                return normalized;
            }
        }
        return "frontend";
    }

    private static String sanitizeLogger(String raw, String source) {
        String cleaned = sanitizeMeta(raw, source);
        if (cleaned == null) {
            return source;
        }
        return cleaned.replaceAll("[^a-zA-Z0-9._-]", "_");
    }

    private static String sanitizeMeta(String raw, String fallback) {
        if (raw == null || raw.isBlank()) {
            return fallback;
        }
        return sanitizeText(raw, MAX_META_LENGTH);
    }

    // Collapse newlines and control characters so each ingested event occupies a single log line.
    private static String sanitizeText(String raw, int maxLength) {
        String singleLine = raw.replace('\r', ' ')
                .replace('\n', ' ')
                .replace('\t', ' ')
                .replaceAll("[\\x00-\\x1F\\x7F]", "")
                .trim();
        if (singleLine.length() > maxLength) {
            return singleLine.substring(0, maxLength) + "...(truncated)";
        }
        return singleLine;
    }

    private static void putOrRemove(String key, String value) {
        if (value == null || value.isBlank()) {
            MDC.remove(key);
        } else {
            MDC.put(key, value);
        }
    }
}
