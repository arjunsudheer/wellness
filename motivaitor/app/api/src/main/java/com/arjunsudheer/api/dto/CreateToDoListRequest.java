package com.arjunsudheer.api.dto;

/**
 * Request payload for creating a new to-do list.
 *
 * @param name desired list name (defaults to {@code "Untitled List"} when blank)
 */
public record CreateToDoListRequest(String name) {
}
