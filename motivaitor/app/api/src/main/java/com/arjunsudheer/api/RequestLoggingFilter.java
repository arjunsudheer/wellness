package com.arjunsudheer.api;

import java.io.IOException;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Assigns a correlation {@code traceId}, sets MDC context for backend logs,
 * and logs completed HTTP requests with status and latency.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class RequestLoggingFilter extends OncePerRequestFilter {

    public static final String TRACE_HEADER = "X-Trace-Id";
    public static final String MDC_SOURCE = "source";
    public static final String MDC_TRACE_ID = "traceId";

    private static final Logger log = LoggerFactory.getLogger(RequestLoggingFilter.class);

    /** Creates the request logging filter. */
    public RequestLoggingFilter() {}

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {
        String traceId = normalizeTraceId(request.getHeader(TRACE_HEADER));
        MDC.put(MDC_SOURCE, "backend");
        MDC.put(MDC_TRACE_ID, traceId);
        response.setHeader(TRACE_HEADER, traceId);

        long startNanos = System.nanoTime();
        try {
            filterChain.doFilter(request, response);
        } finally {
            long durationMs = (System.nanoTime() - startNanos) / 1_000_000L;
            String path = request.getRequestURI();
            int status = response.getStatus();
            if (shouldLog(path, request.getMethod(), status)) {
                String query = request.getQueryString();
                String target = (query == null || query.isBlank()) ? path : path + "?" + query;
                log.info("HTTP {} {} -> {} ({}ms)", request.getMethod(), target, status, durationMs);
            }
            MDC.clear();
        }
    }

    private static boolean shouldLog(String path, String method, int status) {
        if ("OPTIONS".equalsIgnoreCase(method)) {
            return false;
        }
        if ("/actuator/health".equals(path)) {
            return false;
        }
        if ("/logs".equals(path) && status < 400) {
            return false;
        }
        return true;
    }

    static String normalizeTraceId(String raw) {
        if (raw != null) {
            String trimmed = raw.trim();
            if (!trimmed.isEmpty() && trimmed.length() <= 64 && trimmed.matches("[a-zA-Z0-9._-]+")) {
                return trimmed;
            }
        }
        return UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    }
}
