package com.arjunsudheer.agent.dto;

/**
 * Representation of a to-do list returned by the core API.
 *
 * @param id   list identifier
 * @param name list display name
 */
public record ToDoListDto(int id, String name) {
}
