package com.arjunsudheer.agent.dto;

import java.util.List;

public record CheckInPrompt(
        String currentDate,
        List<String> incompleteTasks,
        List<String> overdueTasks) {
}
