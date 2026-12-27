package com.arjunsudheer.api.dto;

/**
 * Prompt request forwarded to the AI coach.
 *
 * @param prompt    user or scheduled check-in prompt text
 * @param sessionId optional conversation session identifier
 */
public record ChatRequest(String prompt, String sessionId) {
}
