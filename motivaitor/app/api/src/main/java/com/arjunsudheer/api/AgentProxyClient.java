package com.arjunsudheer.api;

import java.util.Map;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

import com.arjunsudheer.api.dto.ChatRequest;
import com.arjunsudheer.api.dto.ChatResponse;

/**
 * HTTP client bridging the core API to the sandboxed agent's single
 * {@code POST /promptAgent} endpoint.
 */
@Component
public class AgentProxyClient {

    private static final Logger log = LoggerFactory.getLogger(AgentProxyClient.class);

    private final boolean agentEnabled;
    private final RestClient agentClient;

    /**
     * Creates a proxy client configured with bounded connection and read timeouts.
     *
     * @param agentEnabled whether proxying requests to the agent service is enabled
     * @param agentBaseUrl base URL of the sandboxed agent on the internal network
     */
    public AgentProxyClient(
            @Value("${app.agent.enabled:true}") boolean agentEnabled,
            @Value("${app.agent.base-url:http://localhost:8082}") String agentBaseUrl) {
        this.agentEnabled = agentEnabled;
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(5_000);
        // Local LLM inference can take substantially longer than CRUD queries.
        requestFactory.setReadTimeout(120_000);
        this.agentClient = RestClient.builder()
                .baseUrl(agentBaseUrl)
                .requestFactory(requestFactory)
                .build();
    }

    /**
     * Reports whether calls to the sandboxed agent are enabled by configuration.
     *
     * @return {@code true} if the agent proxy is enabled
     */
    public boolean isEnabled() {
        return agentEnabled;
    }

    /**
     * Sends a prompt to the sandboxed agent and returns its plain-text reply.
     *
     * @param prompt    trimmed user or check-in prompt text
     * @param sessionId conversation session identifier used for agent-side history
     * @return agent response payload
     * @throws BadRequestException         if the agent rejects the prompt with HTTP {@code 4xx}
     * @throws ServiceUnavailableException if the agent is disabled, unreachable, or returns an error
     */
    public ChatResponse promptAgent(String prompt, String sessionId) {
        if (!agentEnabled) {
            log.info("Skipping agent call for session '{}' because agent is disabled.", sessionId);
            throw new ServiceUnavailableException("AI coach is disabled.");
        }
        String traceId = MDC.get(RequestLoggingFilter.MDC_TRACE_ID);
        long startNanos = System.nanoTime();
        log.info("Forwarding prompt to agent for session '{}' (promptChars={})", sessionId, prompt.length());
        try {
            var spec = agentClient.post().uri("/promptAgent");
            if (traceId != null && !traceId.isBlank()) {
                spec = spec.header(RequestLoggingFilter.TRACE_HEADER, traceId);
            }
            ChatResponse response = spec
                    .body(new ChatRequest(prompt, sessionId))
                    .retrieve()
                    .body(ChatResponse.class);
            long durationMs = (System.nanoTime() - startNanos) / 1_000_000L;
            if (response == null) {
                log.warn("Agent returned empty body for session '{}' after {}ms", sessionId, durationMs);
                throw new ServiceUnavailableException("Your AI coach returned an empty response. Please try again.");
            }
            log.info("Agent responded for session '{}' in {}ms (responseChars={})",
                    sessionId, durationMs, response.response() == null ? 0 : response.response().length());
            return response;
        } catch (RestClientResponseException ex) {
            long durationMs = (System.nanoTime() - startNanos) / 1_000_000L;
            String message = extractErrorMessage(ex, "Your AI coach is unavailable right now. Please try again.");
            log.warn("Agent returned HTTP {} for session '{}' after {}ms: {}",
                    ex.getStatusCode().value(), sessionId, durationMs, message);
            if (ex.getStatusCode().is4xxClientError()) {
                throw new BadRequestException(message);
            }
            throw new ServiceUnavailableException(message);
        } catch (RestClientException ex) {
            long durationMs = (System.nanoTime() - startNanos) / 1_000_000L;
            log.warn("Could not reach agent for session '{}' after {}ms: {}", sessionId, durationMs, ex.getMessage());
            throw new ServiceUnavailableException("Could not reach your AI coach. Please try again.");
        }
    }

    // Shared helper keeps blank-session normalization consistent across callers.
    static String normalizeSessionId(String sessionId) {
        return (sessionId == null || sessionId.isBlank()) ? "default-session" : sessionId.trim();
    }

    // Upstream errors arrive as {"error": "..."}; guard deserialization so non-JSON bodies
    // never leak raw HTML or stack traces back to the chat UI.
    private static String extractErrorMessage(RestClientResponseException ex, String fallback) {
        try {
            Map<String, Object> body = ex.getResponseBodyAs(new ParameterizedTypeReference<>() {});
            if (body != null && body.get("error") instanceof String error && !error.isBlank()) {
                return error.trim();
            }
        } catch (RuntimeException ignored) {
            // Fall back to sanitized generic message when upstream body is not JSON.
        }
        return fallback;
    }
}
