package com.arjunsudheer.api.dto;

public record CreateToDoItemRequest(String name, String dueDate, String status, Integer belongsTo) {
}
