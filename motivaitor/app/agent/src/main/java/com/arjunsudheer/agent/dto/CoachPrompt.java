package com.arjunsudheer.agent.dto;

/**
 * Input domain object passed into {@code MotivaitorCoachAgent}.
 *
 * @param currentDate         ISO-8601 current date
 * @param conversationHistory formatted prior transcript for the session
 * @param userMessage         latest prompt text
 */
public record CoachPrompt(String currentDate, String conversationHistory, String userMessage) {
}
