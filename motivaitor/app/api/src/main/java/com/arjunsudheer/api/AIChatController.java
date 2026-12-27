package com.arjunsudheer.api;

import org.slf4j.MDC;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import com.arjunsudheer.api.dto.ChatRequest;
import com.arjunsudheer.api.dto.ChatResponse;
import com.arjunsudheer.api.dto.CheckInResponse;

/**
 * REST endpoints exposing AI coaching and daily check-in summaries to the frontend.
 */
@RestController
public class AIChatController {

    private final AgentProxyClient agentProxyClient;
    private final DailyCheckInService dailyCheckInService;

    /**
     * Creates a chat controller delegating to the agent proxy and check-in service.
     *
     * @param agentProxyClient    proxy client for the sandboxed agent
     * @param dailyCheckInService service managing the cached daily check-in summary
     */
    public AIChatController(AgentProxyClient agentProxyClient, DailyCheckInService dailyCheckInService) {
        this.agentProxyClient = agentProxyClient;
        this.dailyCheckInService = dailyCheckInService;
    }

    /**
     * Returns today's daily check-in summary once available.
     *
     * @return HTTP {@code 200} with check-in availability and message
     */
    @GetMapping("/ai-chat/check-in")
    public ResponseEntity<CheckInResponse> checkIn() {
        return ResponseEntity.ok(dailyCheckInService.getDailyCheckIn());
    }

    /**
     * Validates a chat prompt and forwards it to the sandboxed agent.
     *
     * @param request chat request containing the user prompt and optional session ID
     * @return HTTP {@code 200} with the coach reply
     * @throws BadRequestException if the prompt is missing or blank
     */
    @PostMapping("/ai-chat")
    public ResponseEntity<ChatResponse> chat(@RequestBody ChatRequest request) {
        if (request == null || request.prompt() == null || request.prompt().trim().isEmpty()) {
            throw new BadRequestException("Prompt is required.");
        }
        String sessionId = AgentProxyClient.normalizeSessionId(request.sessionId());
        MDC.put("sessionId", sessionId);
        try {
            return ResponseEntity.ok(agentProxyClient.promptAgent(request.prompt().trim(), sessionId));
        } finally {
            MDC.remove("sessionId");
        }
    }
}
