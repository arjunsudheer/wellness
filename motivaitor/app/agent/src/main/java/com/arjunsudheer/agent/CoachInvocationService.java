package com.arjunsudheer.agent;

import java.time.Clock;
import java.time.LocalDate;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import com.arjunsudheer.agent.dto.CoachPrompt;
import com.arjunsudheer.agent.dto.CoachReply;
import com.embabel.agent.api.invocation.AgentInvocation;
import com.embabel.agent.core.AgentPlatform;
import com.embabel.agent.core.ProcessOptions;

/**
 * Orchestrates Embabel coach invocations, records conversation history, and
 * translates internal failures into clean user-facing error messages.
 */
@Service
public class CoachInvocationService {

    private static final Logger log = LoggerFactory.getLogger(CoachInvocationService.class);

    /**
     * Exhaustive outcome of invoking the coach agent so HTTP status mapping stays in the controller.
     */
    public sealed interface PromptResult permits PromptResult.Ok, PromptResult.InvalidRequest, PromptResult.Unavailable {
        /**
         * Successful agent invocation containing the plain-text reply.
         *
         * @param message coach reply text
         */
        record Ok(String message) implements PromptResult {}

        /**
         * Rejected caller input containing a user-facing validation message.
         *
         * @param error validation error message
         */
        record InvalidRequest(String error) implements PromptResult {}

        /**
         * Disabled or unreachable agent/LLM containing a sanitized error message.
         *
         * @param error cleaned error message safe to display in the chat UI
         */
        record Unavailable(String error) implements PromptResult {}
    }

    private final ObjectProvider<AgentPlatform> agentPlatformProvider;
    private final ChatHistoryStore chatHistoryStore;
    private final AgentTraceShipper traceShipper;
    private final Clock clock;
    private final boolean aiEnabled;

    /**
     * Creates a new invocation service.
     *
     * @param agentPlatformProvider lazy provider so the service still starts when AI auto-config is disabled
     * @param chatHistoryStore      bounded in-memory conversation store
     * @param traceShipper          async trace shipper forwarding events to the core API
     * @param clock                 timezone-aware clock for prompt dates
     * @param aiEnabled             feature flag toggling LLM calls
     */
    public CoachInvocationService(
            ObjectProvider<AgentPlatform> agentPlatformProvider,
            ChatHistoryStore chatHistoryStore,
            AgentTraceShipper traceShipper,
            Clock clock,
            @Value("${app.ai.enabled:true}") boolean aiEnabled) {
        this.agentPlatformProvider = agentPlatformProvider;
        this.chatHistoryStore = chatHistoryStore;
        this.traceShipper = traceShipper;
        this.clock = clock;
        this.aiEnabled = aiEnabled;
    }

    /**
     * Validates a prompt, invokes the Embabel coach agent with session history and trace capture,
     * and records the turn.
     *
     * @param rawPrompt    raw prompt text from the caller
     * @param rawSessionId optional conversation session ID (defaults to {@code "default-session"})
     * @param traceId      correlation identifier linking API and agent logs
     * @return structured {@link PromptResult} representing success, bad input, or unavailability
     */
    public PromptResult promptAgent(String rawPrompt, String rawSessionId, String traceId) {
        if (rawPrompt == null || rawPrompt.trim().isEmpty()) {
            traceShipper.emit("WARN", "agent.invocation", "prompt.invalid",
                    "Rejected blank prompt", rawSessionId, traceId);
            return new PromptResult.InvalidRequest("Prompt is required.");
        }
        AgentPlatform agentPlatform = agentPlatformProvider.getIfAvailable();
        if (!aiEnabled || agentPlatform == null) {
            traceShipper.emit("WARN", "agent.invocation", "prompt.disabled",
                    "AI coach is disabled or AgentPlatform is unavailable", rawSessionId, traceId);
            return new PromptResult.Unavailable("AI coach is currently disabled.");
        }

        String prompt = rawPrompt.trim();
        String sessionId = (rawSessionId == null || rawSessionId.isBlank())
                ? "default-session"
                : rawSessionId.trim();

        String history = chatHistoryStore.getFormattedHistory(sessionId);
        CoachPrompt coachPrompt = new CoachPrompt(LocalDate.now(clock).toString(), history, prompt);

        long startNanos = System.nanoTime();
        log.info("Starting agent invocation for session '{}' (traceId={}, promptChars={})",
                sessionId, traceId, prompt.length());
        traceShipper.emit("INFO", "agent.invocation", "prompt.start",
                "promptChars=%d historyChars=%d".formatted(prompt.length(), history.length()),
                sessionId, traceId);

        AgentTraceListener traceListener = new AgentTraceListener(sessionId, traceId, traceShipper);
        ProcessOptions options = ProcessOptions.DEFAULT
                .withContextId(sessionId)
                .withListener(traceListener);

        try {
            AgentInvocation<CoachReply> invocation = AgentInvocation.create(agentPlatform, CoachReply.class)
                    .withProcessOptions(options);
            CoachReply reply = invocation.invoke(coachPrompt);
            String responseText = (reply != null && reply.message() != null && !reply.message().isBlank())
                    ? reply.message().trim()
                    : "I processed your request.";

            chatHistoryStore.appendTurn(sessionId, prompt, responseText);
            long durationMs = (System.nanoTime() - startNanos) / 1_000_000L;
            log.info("Completed agent invocation for session '{}' in {}ms (traceId={}, responseChars={})",
                    sessionId, durationMs, traceId, responseText.length());
            traceShipper.emit("INFO", "agent.invocation", "prompt.complete",
                    "durationMs=%d responseChars=%d".formatted(durationMs, responseText.length()),
                    sessionId, traceId);
            return new PromptResult.Ok(responseText);
        } catch (RuntimeException ex) {
            long durationMs = (System.nanoTime() - startNanos) / 1_000_000L;
            // Log full exception details server-side and return a sanitized message so internal
            // hostnames, HTTP client details, or stack traces never reach the browser chat panel.
            log.warn("Agent invocation failed for session '{}' after {}ms (traceId={}): {}",
                    sessionId, durationMs, traceId, ex.getMessage(), ex);
            traceShipper.emit("ERROR", "agent.invocation", "prompt.failed",
                    "durationMs=%d error=%s".formatted(durationMs, AgentTraceListener.preview(ex.getMessage())),
                    sessionId, traceId);
            return new PromptResult.Unavailable("Your AI coach is temporarily unavailable. Please try again.");
        }
    }
}
