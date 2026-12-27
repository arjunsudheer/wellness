package com.arjunsudheer.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.slf4j.MDC;

import com.embabel.agent.api.event.ToolCallRequestEvent;
import com.embabel.agent.api.event.ToolCallResponseEvent;
import com.embabel.agent.api.event.ToolLoopCompletedEvent;
import com.embabel.agent.api.event.ToolLoopStartEvent;
import com.embabel.agent.core.Action;
import com.embabel.agent.core.AgentProcess;
import com.embabel.agent.core.ToolGroupMetadata;
import com.embabel.common.ai.model.LlmOptions;

class AgentTraceListenerTest {

    @Test
    void shipsToolLoopAndToolCallEventsAndRestoresMdc() {
        var shipper = mock(AgentTraceShipper.class);
        var listener = new AgentTraceListener("sess-1", "trace-1", shipper);
        var process = mock(AgentProcess.class);
        when(process.getId()).thenReturn("proc-1");
        var action = mock(Action.class);

        MDC.put("traceId", "outer");
        try {
            listener.onProcessEvent(new ToolLoopStartEvent(
                    process, action, List.of("listToDoItems"), 5, "ix-1", String.class));

            var toolReq = new ToolCallRequestEvent(
                    process, action, "listToDoItems", mock(ToolGroupMetadata.class), "{}", LlmOptions.withDefaultLlm(), "corr-1");
            listener.onProcessEvent(toolReq);

            listener.onProcessEvent(new ToolCallResponseEvent(
                    toolReq, "task-1", Duration.ofMillis(42)));

            listener.onProcessEvent(new ToolLoopCompletedEvent(
                    process, action, List.of("listToDoItems"), 5, "ix-1", String.class, 2, false, Duration.ofMillis(120)));

            assertThat(MDC.get("traceId")).isEqualTo("outer");
            assertThat(MDC.get("sessionId")).isNull();
        } finally {
            MDC.clear();
        }

        verify(shipper).emit(eq("INFO"), eq("agent.trace"), eq("tool.loop.start"),
                contains("listToDoItems"), eq("sess-1"), eq("trace-1"));
        verify(shipper).emit(eq("INFO"), eq("agent.trace"), eq("tool.call.request"),
                contains("listToDoItems"), eq("sess-1"), eq("trace-1"));
        verify(shipper).emit(eq("INFO"), eq("agent.trace"), eq("tool.call.response"),
                contains("durationMs=42"), eq("sess-1"), eq("trace-1"));
        verify(shipper).emit(eq("INFO"), eq("agent.trace"), eq("tool.loop.completed"),
                contains("iterations=2"), eq("sess-1"), eq("trace-1"));
    }

    @Test
    void truncatesLongPreviewsAndCollapsesNewlines() {
        String longText = "line1\n" + "a".repeat(350);
        String preview = AgentTraceListener.preview(longText);
        assertThat(preview).doesNotContain("\n").endsWith("...(truncated)");
        assertThat(AgentTraceListener.preview("   ")).isEmpty();
    }
}
