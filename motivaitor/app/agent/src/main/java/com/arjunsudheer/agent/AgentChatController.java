package com.arjunsudheer.agent;

import java.util.Map;
import java.util.UUID;

import org.slf4j.MDC;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

import com.arjunsudheer.agent.CoachInvocationService.PromptResult;
import com.arjunsudheer.agent.dto.ChatRequest;
import com.arjunsudheer.agent.dto.ChatResponse;

/**
 * Single public endpoint for the sandboxed AI agent service.
 */
@RestController
public class AgentChatController {

    private final CoachInvocationService coachInvocationService;

    /**
     * Creates a controller delegating prompt execution to {@link CoachInvocationService}.
     *
     * @param coachInvocationService service running Embabel invocations and managing history
     */
    public AgentChatController(CoachInvocationService coachInvocationService) {
        this.coachInvocationService = coachInvocationService;
    }

    /**
     * Runs a coaching prompt and returns either the plain-text reply or a cleaned error response.
     *
     * @param request optional request body containing {@code prompt} and {@code sessionId}
     * @return HTTP {@code 200} with {@link ChatResponse}, {@code 400} on invalid input,
     *         or {@code 503} when the agent or local LLM is unavailable
     */
    @PostMapping("/promptAgent")
    public ResponseEntity<?> promptAgent(
            @RequestBody(required = false) ChatRequest request,
            @RequestHeader(value = "X-Trace-Id", required = false) String rawTraceId) {
        String prompt = request == null ? null : request.prompt();
        String sessionId = request == null ? null : request.sessionId();
        String traceId = normalizeTraceId(rawTraceId);
        MDC.put("traceId", traceId);
        try {
            PromptResult result = coachInvocationService.promptAgent(prompt, sessionId, traceId);

            return switch (result) {
                case PromptResult.Ok ok -> ResponseEntity.ok(new ChatResponse(ok.message(), true));
                case PromptResult.InvalidRequest invalid -> ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body(Map.of("error", invalid.error()));
                case PromptResult.Unavailable unavailable -> ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                        .body(Map.of("error", unavailable.error()));
            };
        } finally {
            MDC.remove("traceId");
        }
    }

    private static String normalizeTraceId(String raw) {
        if (raw != null) {
            String trimmed = raw.trim();
            if (!trimmed.isEmpty() && trimmed.length() <= 64 && trimmed.matches("[a-zA-Z0-9._-]+")) {
                return trimmed;
            }
        }
        return UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    }
}
