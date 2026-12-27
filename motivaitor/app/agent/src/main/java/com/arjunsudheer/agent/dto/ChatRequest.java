package com.arjunsudheer.agent.dto;

/**
 * Prompt request accepted by {@code POST /promptAgent}.
 *
 * @param prompt    user or check-in prompt text
 * @param sessionId optional conversation session identifier
 */
public record ChatRequest(String prompt, String sessionId) {
}
