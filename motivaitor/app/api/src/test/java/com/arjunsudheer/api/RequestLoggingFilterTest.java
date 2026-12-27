package com.arjunsudheer.api;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.slf4j.MDC;
import org.springframework.core.io.ClassPathResource;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.classic.joran.JoranConfigurator;
import ch.qos.logback.classic.spi.LoggingEvent;
import ch.qos.logback.core.spi.FilterReply;

class RequestLoggingFilterTest {

    private final RequestLoggingFilter filter = new RequestLoggingFilter();

    @Test
    void logSourceFilterMatchesConfiguredMdcSource() {
        var filter = new LogSourceFilter();
        filter.setSource("agent");
        filter.setOnMatch(FilterReply.ACCEPT);
        filter.setOnMismatch(FilterReply.DENY);

        var loggerContext = new LoggerContext();
        var logger = loggerContext.getLogger("test");
        var agentEvent = new LoggingEvent("fqcn", logger, Level.INFO, "trace", null, null);
        agentEvent.setMDCPropertyMap(Map.of(RequestLoggingFilter.MDC_SOURCE, "agent"));
        var backendEvent = new LoggingEvent("fqcn", logger, Level.INFO, "info", null, null);
        backendEvent.setMDCPropertyMap(Map.of(RequestLoggingFilter.MDC_SOURCE, "backend"));

        assertThat(filter.decide(agentEvent)).isEqualTo(FilterReply.NEUTRAL);
        filter.start();
        assertThat(filter.decide(agentEvent)).isEqualTo(FilterReply.ACCEPT);
        assertThat(filter.decide(backendEvent)).isEqualTo(FilterReply.DENY);
        filter.stop();
        loggerContext.stop();
    }

    @Test
    void logbackSpringXmlRoutesInfoErrorsAndTracesToSeparateFiles(@TempDir Path tempDir) throws Exception {
        var context = new LoggerContext();
        context.putProperty("LOG_DIR", tempDir.toString());
        var configurator = new JoranConfigurator();
        configurator.setContext(context);
        try (var in = new ClassPathResource("logback-spring.xml").getInputStream()) {
            configurator.doConfigure(in);
        }

        try {
            var root = context.getLogger("com.arjunsudheer.api.Test");

            var backendInfo = new LoggingEvent("fqcn", root, Level.INFO, "backend-info", null, null);
            backendInfo.setMDCPropertyMap(Map.of());
            root.callAppenders(backendInfo);

            var backendWarn = new LoggingEvent("fqcn", root, Level.WARN, "backend-warn", null, null);
            backendWarn.setMDCPropertyMap(Map.of("source", "backend"));
            root.callAppenders(backendWarn);

            var frontendInfo = new LoggingEvent("fqcn", root, Level.INFO, "frontend-info", null, null);
            frontendInfo.setMDCPropertyMap(Map.of("source", "frontend", "traceId", "tr-fe"));
            root.callAppenders(frontendInfo);

            var frontendError = new LoggingEvent("fqcn", root, Level.ERROR, "frontend-error", null, null);
            frontendError.setMDCPropertyMap(Map.of("source", "frontend", "traceId", "tr-fe"));
            root.callAppenders(frontendError);

            var agentInfo = new LoggingEvent("fqcn", root, Level.INFO, "agent-trace-info", null, null);
            agentInfo.setMDCPropertyMap(Map.of("source", "agent", "traceId", "tr-1", "sessionId", "s1"));
            root.callAppenders(agentInfo);

            var agentError = new LoggingEvent("fqcn", root, Level.ERROR, "agent-trace-error", null, null);
            agentError.setMDCPropertyMap(Map.of("source", "agent", "traceId", "tr-1", "sessionId", "s1"));
            root.callAppenders(agentError);
        } finally {
            context.stop();
        }

        String infoLog = Files.readString(tempDir.resolve("info.log"));
        String errorLog = Files.readString(tempDir.resolve("error.log"));
        String tracesLog = Files.readString(tempDir.resolve("traces.log"));

        assertThat(infoLog)
                .contains("[backend]")
                .contains("backend-info")
                .contains("[frontend]")
                .contains("frontend-info")
                .doesNotContain("[]")
                .doesNotContain("[session=]")
                .doesNotContain("backend-warn")
                .doesNotContain("frontend-error")
                .doesNotContain("agent-trace");

        assertThat(errorLog)
                .contains("backend-warn")
                .contains("frontend-error")
                .contains("agent-trace-error")
                .doesNotContain("backend-info")
                .doesNotContain("frontend-info")
                .doesNotContain("agent-trace-info");

        assertThat(tracesLog)
                .contains("[agent]")
                .contains("[tr-1]")
                .contains("[session=s1]")
                .contains("agent-trace-info")
                .contains("agent-trace-error")
                .doesNotContain("backend-")
                .doesNotContain("frontend-");
    }

    @Test
    void preservesValidIncomingTraceIdAndClearsMdc() throws Exception {
        var request = new MockHttpServletRequest("GET", "/getToDoLists");
        request.addHeader(RequestLoggingFilter.TRACE_HEADER, "trace-abc_123");
        var response = new MockHttpServletResponse();

        String[] observedTrace = new String[1];
        String[] observedSource = new String[1];
        filter.doFilter(request, response, (req, res) -> {
            observedTrace[0] = MDC.get(RequestLoggingFilter.MDC_TRACE_ID);
            observedSource[0] = MDC.get(RequestLoggingFilter.MDC_SOURCE);
        });

        assertThat(observedTrace[0]).isEqualTo("trace-abc_123");
        assertThat(observedSource[0]).isEqualTo("backend");
        assertThat(response.getHeader(RequestLoggingFilter.TRACE_HEADER)).isEqualTo("trace-abc_123");
        assertThat(MDC.get(RequestLoggingFilter.MDC_TRACE_ID)).isNull();
        assertThat(MDC.get(RequestLoggingFilter.MDC_SOURCE)).isNull();
    }

    @Test
    void generatesTraceIdWhenMissingOrInvalid() throws Exception {
        var request = new MockHttpServletRequest("GET", "/actuator/health");
        request.addHeader(RequestLoggingFilter.TRACE_HEADER, "bad header\nwith spaces");
        var response = new MockHttpServletResponse();

        filter.doFilter(request, response, new MockFilterChain());

        String generated = response.getHeader(RequestLoggingFilter.TRACE_HEADER);
        assertThat(generated).matches("[0-9a-f]{12}");
    }
}
