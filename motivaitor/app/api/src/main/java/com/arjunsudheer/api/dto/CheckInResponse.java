package com.arjunsudheer.api.dto;

/**
 * Daily check-in availability and summary payload.
 *
 * @param available       {@code true} once the check-in hour is reached and a summary is ready
 * @param date            ISO-8601 calendar date of the check-in
 * @param response        check-in message text, or {@code null} when unavailable
 * @param overdueCount    number of overdue tasks included
 * @param incompleteCount number of active (non-overdue) incomplete tasks included
 */
public record CheckInResponse(
        boolean available,
        String date,
        String response,
        int overdueCount,
        int incompleteCount) {
}
