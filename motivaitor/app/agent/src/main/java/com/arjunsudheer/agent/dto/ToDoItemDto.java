package com.arjunsudheer.agent.dto;

public record ToDoItemDto(int id, String name, String date, boolean completed, String belongsTo) {
}
