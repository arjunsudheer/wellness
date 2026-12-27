package com.arjunsudheer.agent.dto;

/**
 * Plain-text reply returned by {@code POST /promptAgent}.
 *
 * @param response coach reply text
 * @param reload   whether the caller should reload task state
 */
public record ChatResponse(String response, boolean reload) {
}
