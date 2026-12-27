package com.arjunsudheer.api.dto;

/**
 * Representation of a persisted to-do list.
 *
 * @param id   list identifier
 * @param name list display name
 */
public record ToDoListDto(int id, String name) {
}
