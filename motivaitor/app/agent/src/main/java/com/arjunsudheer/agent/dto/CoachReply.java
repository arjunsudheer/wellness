package com.arjunsudheer.agent.dto;

/**
 * Output domain object returned by {@code MotivaitorCoachAgent}.
 *
 * @param message trimmed plain-text coaching reply
 */
public record CoachReply(String message) {
}
