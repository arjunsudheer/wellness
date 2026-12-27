package com.arjunsudheer.api;

import java.util.Map;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

import com.arjunsudheer.api.dto.ChatRequest;
import com.arjunsudheer.api.dto.ChatResponse;
import com.arjunsudheer.api.dto.CheckInResponse;

@RestController
public class AIChatController {

    private final boolean agentEnabled;
    private final RestClient agentClient;

    public AIChatController(
            @Value("${app.agent.enabled:true}") boolean agentEnabled,
            @Value("${app.agent.base-url:http://localhost:8082}") String agentBaseUrl) {
        this.agentEnabled = agentEnabled;
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(5_000);
        requestFactory.setReadTimeout(120_000);
        this.agentClient = RestClient.builder()
                .baseUrl(agentBaseUrl)
                .requestFactory(requestFactory)
                .build();
    }

    @GetMapping("/ai-chat/status")
    public ResponseEntity<Map<String, Object>> status() {
        if (!agentEnabled) {
            return ResponseEntity.ok(Map.of(
                    "enabled", false,
                    "reachable", false,
                    "message", "AI agent proxy is disabled."));
        }

        try {
            @SuppressWarnings("unchecked")
            Map<String, Object> agentStatus = agentClient.get()
                    .uri("/ai-chat/status")
                    .retrieve()
                    .body(Map.class);
            if (agentStatus == null) {
                return ResponseEntity.ok(Map.of("enabled", true, "reachable", true));
            }
            return ResponseEntity.ok(agentStatus);
        } catch (RestClientException ex) {
            return ResponseEntity.ok(Map.of(
                    "enabled", true,
                    "reachable", false,
                    "message", "Sandboxed AI agent is not reachable."));
        }
    }

    @GetMapping("/ai-chat/check-in")
    public ResponseEntity<CheckInResponse> checkIn(
            @RequestParam(defaultValue = "default-session") String sessionId) {
        if (!agentEnabled) {
            return ResponseEntity.ok(new CheckInResponse(false, null, null, 0, 0));
        }

        try {
            CheckInResponse response = agentClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .path("/ai-chat/check-in")
                            .queryParam("sessionId", sessionId)
                            .build())
                    .retrieve()
                    .body(CheckInResponse.class);
            return ResponseEntity.ok(response != null ? response : new CheckInResponse(false, null, null, 0, 0));
        } catch (RestClientException ex) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(new CheckInResponse(false, null, null, 0, 0));
        }
    }

    @PostMapping("/ai-chat")
    public ResponseEntity<?> chat(@RequestBody ChatRequest request) {
        if (request == null || request.prompt() == null || request.prompt().trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Prompt is required."));
        }
        if (!agentEnabled) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(Map.of("error", "AI agent is disabled."));
        }

        try {
            ChatResponse response = agentClient.post()
                    .uri("/ai-chat")
                    .body(request)
                    .retrieve()
                    .body(ChatResponse.class);
            return ResponseEntity.ok(response);
        } catch (RestClientResponseException ex) {
            return ResponseEntity.status(ex.getStatusCode()).body(ex.getResponseBodyAsString());
        } catch (RestClientException ex) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(Map.of("error", "Could not reach the sandboxed AI agent."));
        }
    }
}
