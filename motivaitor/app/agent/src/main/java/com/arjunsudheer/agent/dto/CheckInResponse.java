package com.arjunsudheer.agent.dto;

public record CheckInResponse(
        boolean available,
        String date,
        String response,
        int overdueCount,
        int incompleteCount) {
}
