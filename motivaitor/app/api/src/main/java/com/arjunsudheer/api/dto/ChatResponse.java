package com.arjunsudheer.api.dto;

/**
 * Reply returned from the AI coach.
 *
 * @param response plain-text assistant message
 * @param reload   whether the frontend should refresh task data
 */
public record ChatResponse(String response, boolean reload) {
}
