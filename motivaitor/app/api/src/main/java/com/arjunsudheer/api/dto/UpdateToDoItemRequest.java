package com.arjunsudheer.api.dto;

public record UpdateToDoItemRequest(Integer id, String name, String dueDate, String status) {
}
