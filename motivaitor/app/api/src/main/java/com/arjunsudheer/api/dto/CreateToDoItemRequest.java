package com.arjunsudheer.api.dto;

/**
 * Request payload for creating a new to-do item.
 *
 * @param name      task name
 * @param dueDate   ISO-8601 due date ({@code YYYY-MM-DD})
 * @param status    optional initial status (defaults to {@code "Active"} when blank)
 * @param belongsTo owning to-do list ID
 */
public record CreateToDoItemRequest(String name, String dueDate, String status, Integer belongsTo) {
}
