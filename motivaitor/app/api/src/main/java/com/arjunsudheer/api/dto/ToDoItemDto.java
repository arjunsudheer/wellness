package com.arjunsudheer.api.dto;

public record ToDoItemDto(int id, String name, String date, boolean completed, String belongsTo) {
}
