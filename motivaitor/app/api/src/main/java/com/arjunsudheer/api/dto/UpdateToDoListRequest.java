package com.arjunsudheer.api.dto;

/**
 * Request payload for renaming an existing to-do list.
 *
 * @param id   list identifier
 * @param name new list name
 */
public record UpdateToDoListRequest(Integer id, String name) {
}
