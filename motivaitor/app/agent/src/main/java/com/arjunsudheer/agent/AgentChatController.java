package com.arjunsudheer.agent;

import java.time.Clock;
import java.time.LocalDate;
import java.util.Map;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.arjunsudheer.agent.dto.ChatRequest;
import com.arjunsudheer.agent.dto.ChatResponse;
import com.arjunsudheer.agent.dto.CheckInResponse;
import com.arjunsudheer.agent.dto.CoachPrompt;
import com.arjunsudheer.agent.dto.CoachReply;
import com.embabel.agent.api.invocation.AgentInvocation;
import com.embabel.agent.core.AgentPlatform;

@RestController
public class AgentChatController {

    private final ObjectProvider<AgentPlatform> agentPlatformProvider;
    private final ChatHistoryStore chatHistoryStore;
    private final DailyCheckInService dailyCheckInService;
    private final Clock clock;
    private final boolean aiEnabled;
    private final String modelId;
    private final String llmBaseUrl;
    private final int checkInHour;

    public AgentChatController(
            ObjectProvider<AgentPlatform> agentPlatformProvider,
            ChatHistoryStore chatHistoryStore,
            DailyCheckInService dailyCheckInService,
            Clock clock,
            @Value("${app.ai.enabled:true}") boolean aiEnabled,
            @Value("${embabel.models.default-llm:gemma-4-e2b-it}") String modelId,
            @Value("${embabel.agent.platform.models.openai.custom.base-url:http://localhost:8081}") String llmBaseUrl,
            @Value("${app.checkin.hour:17}") int checkInHour) {
        this.agentPlatformProvider = agentPlatformProvider;
        this.chatHistoryStore = chatHistoryStore;
        this.dailyCheckInService = dailyCheckInService;
        this.clock = clock;
        this.aiEnabled = aiEnabled;
        this.modelId = modelId;
        this.llmBaseUrl = llmBaseUrl;
        this.checkInHour = checkInHour;
    }

    @GetMapping("/ai-chat/status")
    public ResponseEntity<Map<String, Object>> status() {
        return ResponseEntity.ok(Map.of(
                "enabled", aiEnabled,
                "reachable", true,
                "sandboxed", true,
                "model", modelId,
                "llmBaseUrl", llmBaseUrl,
                "checkInHour", checkInHour));
    }

    @GetMapping("/ai-chat/check-in")
    public ResponseEntity<CheckInResponse> checkIn(
            @RequestParam(defaultValue = "default-session") String sessionId) {
        return ResponseEntity.ok(dailyCheckInService.getDailyCheckIn(sessionId));
    }

    @PostMapping("/ai-chat")
    public ResponseEntity<?> chat(@RequestBody ChatRequest request) {
        if (request == null || request.prompt() == null || request.prompt().trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Prompt is required."));
        }
        AgentPlatform agentPlatform = agentPlatformProvider.getIfAvailable();
        if (!aiEnabled || agentPlatform == null) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(Map.of("error", "AI agent is currently disabled."));
        }

        String prompt = request.prompt().trim();
        String sessionId = (request.sessionId() == null || request.sessionId().isBlank())
                ? "default-session"
                : request.sessionId().trim();

        String history = chatHistoryStore.getFormattedHistory(sessionId);
        CoachPrompt coachPrompt = new CoachPrompt(LocalDate.now(clock).toString(), history, prompt);

        try {
            AgentInvocation<CoachReply> invocation = AgentInvocation.create(agentPlatform, CoachReply.class);
            CoachReply reply = invocation.invoke(coachPrompt);
            String responseText = (reply != null && reply.message() != null)
                    ? reply.message()
                    : "I processed your request.";

            chatHistoryStore.appendUserMessage(sessionId, prompt);
            chatHistoryStore.appendAssistantMessage(sessionId, responseText);

            return ResponseEntity.ok(new ChatResponse(responseText, true));
        } catch (RuntimeException ex) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(Map.of("error", "Local LLM is unavailable: " + ex.getMessage()));
        }
    }
}
