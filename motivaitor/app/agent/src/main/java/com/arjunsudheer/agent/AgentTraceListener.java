package com.arjunsudheer.agent;

import java.util.stream.Collectors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;

import com.embabel.agent.api.event.ActionExecutionResultEvent;
import com.embabel.agent.api.event.ActionExecutionStartEvent;
import com.embabel.agent.api.event.AgentProcessCompletedEvent;
import com.embabel.agent.api.event.AgentProcessCreationEvent;
import com.embabel.agent.api.event.AgentProcessEvent;
import com.embabel.agent.api.event.AgentProcessFailedEvent;
import com.embabel.agent.api.event.AgentProcessPlanFormulatedEvent;
import com.embabel.agent.api.event.AgenticEventListener;
import com.embabel.agent.api.event.GoalAchievedEvent;
import com.embabel.agent.api.event.LlmCallFailedEvent;
import com.embabel.agent.api.event.LlmRequestEvent;
import com.embabel.agent.api.event.LlmResponseEvent;
import com.embabel.agent.api.event.LlmRetryEvent;
import com.embabel.agent.api.event.ToolCallRequestEvent;
import com.embabel.agent.api.event.ToolCallResponseEvent;
import com.embabel.agent.api.event.ToolLoopCompletedEvent;
import com.embabel.agent.api.event.ToolLoopStartEvent;
import com.embabel.agent.api.event.observation.ToolCallOutcomes;
import com.embabel.agent.core.Usage;
import com.embabel.plan.Step;

/**
 * Per-invocation Embabel {@link AgenticEventListener} that records agent lifecycle,
 * LLM requests/responses, tool loops, tool calls, and goal completion both to local
 * SLF4J logs and asynchronously to the shared log file via {@link AgentTraceShipper}.
 */
public class AgentTraceListener implements AgenticEventListener {

    private static final Logger log = LoggerFactory.getLogger(AgentTraceListener.class);
    private static final String LOGGER_NAME = "agent.trace";
    private static final int MAX_PREVIEW_CHARS = 300;

    private final String sessionId;
    private final String traceId;
    private final AgentTraceShipper traceShipper;

    /**
     * Creates a trace listener bound to a single invocation's session and correlation ID.
     *
     * @param sessionId    conversation session identifier
     * @param traceId      correlation trace identifier
     * @param traceShipper async shipper forwarding events to the core API
     */
    public AgentTraceListener(String sessionId, String traceId, AgentTraceShipper traceShipper) {
        this.sessionId = sessionId;
        this.traceId = traceId;
        this.traceShipper = traceShipper;
    }

    @Override
    public void onProcessEvent(AgentProcessEvent event) {
        if (event == null) {
            return;
        }
        String prevTrace = MDC.get("traceId");
        String prevSession = MDC.get("sessionId");
        putOrRemove("traceId", traceId);
        putOrRemove("sessionId", sessionId);
        try {
            handleEvent(event);
        } finally {
            putOrRemove("traceId", prevTrace);
            putOrRemove("sessionId", prevSession);
        }
    }

    private void handleEvent(AgentProcessEvent event) {
        switch (event) {
            case AgentProcessCreationEvent e -> emit("INFO", "process.created",
                    "agent=%s processId=%s".formatted(
                            e.getAgentProcess().getAgent().getName(),
                            e.getProcessId()));
            case AgentProcessPlanFormulatedEvent e -> {
                String goal = e.getPlan().getGoal() == null ? "none" : e.getPlan().getGoal().getName();
                String actions = e.getPlan().getActions().stream()
                        .map(Step::getName)
                        .collect(Collectors.joining(", "));
                emit("INFO", "process.plan",
                        "goal=%s actions=[%s]".formatted(goal, actions));
            }
            case ActionExecutionStartEvent e -> emit("INFO", "action.start",
                    "action=%s processId=%s".formatted(e.getAction().shortName(), e.getProcessId()));
            case ActionExecutionResultEvent e -> emit("INFO", "action.result",
                    "action=%s status=%s durationMs=%d".formatted(
                            e.getAction().shortName(),
                            e.getActionStatus(),
                            e.getRunningTime().toMillis()));
            case LlmRequestEvent<?> e -> {
                String model = e.getLlmMetadata() == null ? "unknown" : e.getLlmMetadata().getName();
                int messageCount = e.getMessages() == null ? 0 : e.getMessages().size();
                emit("INFO", "llm.request",
                        "model=%s output=%s messages=%d".formatted(
                                model,
                                e.getOutputClass().getSimpleName(),
                                messageCount));
            }
            case LlmResponseEvent<?> e -> emit("INFO", "llm.response",
                    "output=%s durationMs=%d responsePreview=%s".formatted(
                            e.getOutputClass().getSimpleName(),
                            e.getRunningTime().toMillis(),
                            preview(String.valueOf(e.getResponse()))));
            case LlmRetryEvent e -> emit("WARN", "llm.retry",
                    "attempt=%d/%d durationMs=%d error=%s".formatted(
                            e.getAttempts(),
                            e.getMaxAttempts(),
                            e.getRunningTime().toMillis(),
                            preview(String.valueOf(e.getThrowable()))));
            case LlmCallFailedEvent e -> emit("ERROR", "llm.failed",
                    "attempt=%d/%d durationMs=%d error=%s".formatted(
                            e.getAttempts(),
                            e.getMaxAttempts(),
                            e.getRunningTime().toMillis(),
                            preview(String.valueOf(e.getThrowable()))));
            case ToolLoopStartEvent e -> emit("INFO", "tool.loop.start",
                    "tools=%s maxIterations=%d".formatted(e.getToolNames(), e.getMaxIterations()));
            case ToolLoopCompletedEvent e -> emit("INFO", "tool.loop.completed",
                    "iterations=%d replan=%s durationMs=%d".formatted(
                            e.getTotalIterations(),
                            e.getReplanRequested(),
                            e.getRunningTime().toMillis()));
            case ToolCallRequestEvent e -> emit("INFO", "tool.call.request",
                    "tool=%s input=%s".formatted(e.getTool(), preview(e.getToolInput())));
            case ToolCallResponseEvent e -> {
                Throwable err = ToolCallOutcomes.error(e);
                if (err != null) {
                    emit("WARN", "tool.call.error",
                            "tool=%s durationMs=%d error=%s".formatted(
                                    e.getRequest().getTool(),
                                    e.getRunningTime().toMillis(),
                                    preview(err.getMessage())));
                } else {
                    emit("INFO", "tool.call.response",
                            "tool=%s durationMs=%d result=%s".formatted(
                                    e.getRequest().getTool(),
                                    e.getRunningTime().toMillis(),
                                    preview(ToolCallOutcomes.resultText(e))));
                }
            }
            case GoalAchievedEvent e -> emit("INFO", "goal.achieved",
                    "goal=%s processId=%s".formatted(
                            e.getGoal() == null ? "unknown" : e.getGoal().getName(),
                            e.getProcessId()));
            case AgentProcessCompletedEvent e -> {
                Usage usage = e.getAgentProcess().totalUsage();
                emit("INFO", "process.completed",
                        "processId=%s status=%s durationMs=%d promptTokens=%s completionTokens=%s".formatted(
                                e.getProcessId(),
                                e.getStatus().getStatus(),
                                e.getAgentProcess().getRunningTime().toMillis(),
                                usage == null ? "n/a" : usage.getPromptTokens(),
                                usage == null ? "n/a" : usage.getCompletionTokens()));
            }
            case AgentProcessFailedEvent e -> emit("ERROR", "process.failed",
                    "processId=%s status=%s durationMs=%d failure=%s".formatted(
                            e.getProcessId(),
                            e.getStatus().getStatus(),
                            e.getAgentProcess().getRunningTime().toMillis(),
                            preview(String.valueOf(e.getAgentProcess().getFailureInfo()))));
            default -> {
                // Ignore high-volume internal lifecycle events.
            }
        }
    }

    private void emit(String level, String event, String message) {
        switch (level) {
            case "WARN" -> log.warn("[{}] {}", event, message);
            case "ERROR" -> log.error("[{}] {}", event, message);
            default -> log.info("[{}] {}", event, message);
        }
        traceShipper.emit(level, LOGGER_NAME, event, message, sessionId, traceId);
    }

    static String preview(String raw) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String singleLine = raw.replace('\r', ' ').replace('\n', ' ').trim();
        if (singleLine.length() > MAX_PREVIEW_CHARS) {
            return singleLine.substring(0, MAX_PREVIEW_CHARS) + "...(truncated)";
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
