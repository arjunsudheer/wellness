package com.arjunsudheer.api.dto;

/**
 * Representation of a persisted to-do item returned by the core API.
 *
 * @param id        unique item identifier
 * @param name      task title
 * @param date      ISO-8601 due date ({@code YYYY-MM-DD}), or empty string if unset
 * @param completed {@code true} when {@code status} is {@code "Completed"}
 * @param status    persisted task status ({@code "Active"}, {@code "Completed"}, or {@code "Overdue"})
 * @param belongsTo stringified ID of the owning to-do list
 */
public record ToDoItemDto(int id, String name, String date, boolean completed, String status, String belongsTo) {
}
