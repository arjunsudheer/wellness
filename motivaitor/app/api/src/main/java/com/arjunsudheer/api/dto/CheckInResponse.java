package com.arjunsudheer.api.dto;

public record CheckInResponse(
        boolean available,
        String date,
        String response,
        int overdueCount,
        int incompleteCount) {
}
