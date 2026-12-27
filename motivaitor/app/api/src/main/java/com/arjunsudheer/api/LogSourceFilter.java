package com.arjunsudheer.api;

import java.util.Map;

import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.filter.AbstractMatcherFilter;
import ch.qos.logback.core.spi.FilterReply;

/**
 * Logback filter matching events by the MDC {@code source} key (e.g. {@code "agent"})
 * so agent traces can be routed to {@code traces.log} without extra dependencies.
 */
public class LogSourceFilter extends AbstractMatcherFilter<ILoggingEvent> {

    private String source;

    /** Creates the MDC source filter. */
    public LogSourceFilter() {}

    /**
     * Sets the MDC {@code source} value to match.
     *
     * @param source expected MDC {@code source} value
     */
    public void setSource(String source) {
        this.source = source;
    }

    @Override
    public FilterReply decide(ILoggingEvent event) {
        if (!isStarted() || source == null) {
            return FilterReply.NEUTRAL;
        }
        Map<String, String> mdc = event.getMDCPropertyMap();
        String actual = mdc == null ? null : mdc.get(RequestLoggingFilter.MDC_SOURCE);
        return source.equals(actual) ? onMatch : onMismatch;
    }
}
