package com.arjunsudheer.api.dto;

/**
 * Request payload for updating an existing to-do item.
 *
 * @param id      item identifier
 * @param name    updated task name
 * @param dueDate updated ISO-8601 due date ({@code YYYY-MM-DD})
 * @param status  updated status ({@code "Active"}, {@code "Completed"}, or {@code "Overdue"})
 */
public record UpdateToDoItemRequest(Integer id, String name, String dueDate, String status) {
}
