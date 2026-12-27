package com.arjunsudheer.agent;

import java.time.Clock;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClientException;

import com.arjunsudheer.agent.dto.ToDoItemDto;
import com.arjunsudheer.agent.dto.ToDoListDto;
import com.embabel.agent.api.annotation.LlmTool;

@Component
public class ToDoTools {

    static final String DEFAULT_GROUP_NAME = "My Tasks";
    static final int DEFAULT_GROUP_ID = 0;
    private static final Set<String> VALID_STATUSES = Set.of("Active", "Completed", "Overdue");

    private final ToDoApiClient apiClient;
    private final Clock clock;

    public ToDoTools(ToDoApiClient apiClient, Clock clock) {
        this.apiClient = apiClient;
        this.clock = clock;
    }

    @LlmTool(description = "List all to-do lists (groups) with their IDs and names.")
    public String listToDoGroups() {
        try {
            Map<Integer, String> groups = apiClient.getToDoLists();
            if (groups.isEmpty()) {
                return "No to-do lists found.";
            }
            return groups.entrySet().stream()
                    .map(entry -> entry.getKey() + ": " + entry.getValue())
                    .collect(Collectors.joining("\n"));
        } catch (RestClientException ex) {
            return "Error fetching to-do lists: " + ex.getMessage();
        }
    }

    @LlmTool(description = "Create a new to-do list (group).")
    public String addToDoGroup(
            @LlmTool.Param(description = "Name of the new to-do list") String name) {
        String normalized = (name == null || name.trim().isEmpty()) ? "Untitled List" : name.trim();
        try {
            ToDoListDto created = apiClient.addToDoList(normalized);
            return "Created list '" + created.name() + "' (id=" + created.id() + ").";
        } catch (RestClientException ex) {
            return "Could not create list '" + normalized + "': " + ex.getMessage();
        }
    }

    @LlmTool(description = "Rename an existing to-do list (group). Cannot rename the default 'My Tasks' list.")
    public String renameToDoGroup(
            @LlmTool.Param(description = "Current name of the list to rename") String currentName,
            @LlmTool.Param(description = "New name for the list") String newName) {
        if (currentName == null || currentName.trim().isEmpty()) {
            return "Current list name is required.";
        }
        if (newName == null || newName.trim().isEmpty()) {
            return "New list name is required.";
        }
        try {
            Optional<Integer> groupId = findGroupIdByName(currentName.trim());
            if (groupId.isEmpty()) {
                return "List '" + currentName.trim() + "' was not found.";
            }
            if (groupId.get() == DEFAULT_GROUP_ID) {
                return "Cannot rename the default '" + DEFAULT_GROUP_NAME + "' list.";
            }
            ToDoListDto updated = apiClient.renameToDoList(groupId.get(), newName.trim());
            return "Renamed list '" + currentName.trim() + "' to '" + updated.name() + "'.";
        } catch (RestClientException ex) {
            return "Could not rename list '" + currentName.trim() + "': " + ex.getMessage();
        }
    }

    @LlmTool(description = "Delete a to-do list (group) and its tasks by name. Cannot delete 'My Tasks'.")
    public String deleteToDoGroup(
            @LlmTool.Param(description = "Name of the list to delete") String name) {
        if (name == null || name.trim().isEmpty()) {
            return "List name is required.";
        }
        try {
            Optional<Integer> groupId = findGroupIdByName(name.trim());
            if (groupId.isEmpty()) {
                return "List '" + name.trim() + "' was not found.";
            }
            if (groupId.get() == DEFAULT_GROUP_ID) {
                return "Cannot delete the default '" + DEFAULT_GROUP_NAME + "' list.";
            }
            apiClient.deleteToDoList(groupId.get());
            return "Deleted list '" + name.trim() + "'.";
        } catch (RestClientException ex) {
            return "Could not delete list '" + name.trim() + "': " + ex.getMessage();
        }
    }

    @LlmTool(description = "List to-do items with their ID, name, due date, completion status, and list name. Pass an empty string for belongsTo to list items across all groups.")
    public String listToDoItems(
            @LlmTool.Param(description = "Optional list name to filter by, or empty string for all lists", required = false) String belongsTo) {
        try {
            Map<Integer, String> groups = apiClient.getToDoLists();
            List<ToDoItemDto> items;
            if (belongsTo == null || belongsTo.trim().isEmpty()) {
                items = apiClient.getAllToDoItems();
            } else {
                Optional<Integer> groupId = matchGroupId(groups, belongsTo.trim());
                if (groupId.isEmpty()) {
                    return "List '" + belongsTo.trim() + "' was not found.";
                }
                items = apiClient.getToDoItemsByGroup(groupId.get());
            }

            if (items.isEmpty()) {
                return "No to-do items found.";
            }

            LocalDate today = LocalDate.now(clock);
            return items.stream()
                    .map(item -> formatItem(item, groups, today))
                    .collect(Collectors.joining("\n"));
        } catch (RestClientException ex) {
            return "Error fetching to-do items: " + ex.getMessage();
        }
    }

    @LlmTool(description = "Add a new to-do item. Defaults dueDate to today and belongsTo to 'My Tasks' if omitted.")
    public String addToDoItem(
            @LlmTool.Param(description = "Name of the to-do item") String name,
            @LlmTool.Param(description = "Due date in YYYY-MM-DD format, or empty for today", required = false) String dueDate,
            @LlmTool.Param(description = "Name of the list the item belongs to, or empty for 'My Tasks'", required = false) String belongsTo) {
        if (name == null || name.trim().isEmpty()) {
            return "Task name is required.";
        }
        LocalDate parsedDate;
        try {
            parsedDate = (dueDate == null || dueDate.trim().isEmpty())
                    ? LocalDate.now(clock)
                    : LocalDate.parse(dueDate.trim());
        } catch (DateTimeParseException ex) {
            return "Invalid date format. Please use YYYY-MM-DD.";
        }

        String targetGroup = (belongsTo == null || belongsTo.trim().isEmpty())
                ? DEFAULT_GROUP_NAME
                : belongsTo.trim();
        try {
            int groupId = findGroupIdByName(targetGroup).orElse(DEFAULT_GROUP_ID);
            String status = parsedDate.isBefore(LocalDate.now(clock)) ? "Overdue" : "Active";
            ToDoItemDto created = apiClient.addToDoItem(name.trim(), parsedDate.toString(), status, groupId);
            return "Created task '" + created.name() + "' (id=" + created.id() + ", due=" + created.date() + ").";
        } catch (RestClientException ex) {
            return "Could not create task '" + name.trim() + "': " + ex.getMessage();
        }
    }

    @LlmTool(description = "Update an existing to-do item's name, due date (YYYY-MM-DD), and/or status ('Active', 'Completed', or 'Overdue'). Leave any field empty to keep its current value.")
    public String updateToDoItem(
            @LlmTool.Param(description = "Numeric ID of the to-do item to update") int id,
            @LlmTool.Param(description = "New task name, or empty to keep current name", required = false) String name,
            @LlmTool.Param(description = "New due date in YYYY-MM-DD format, or empty to keep current date", required = false) String dueDate,
            @LlmTool.Param(description = "New status: Active, Completed, or Overdue, or empty to keep current status", required = false) String status) {
        try {
            Optional<ToDoItemDto> existingOpt = apiClient.getAllToDoItems().stream()
                    .filter(item -> item.id() == id)
                    .findFirst();
            if (existingOpt.isEmpty()) {
                return "To-do item with id=" + id + " was not found.";
            }
            ToDoItemDto existing = existingOpt.get();

            String nextName = (name == null || name.trim().isEmpty()) ? existing.name() : name.trim();
            String nextDate = (dueDate == null || dueDate.trim().isEmpty()) ? existing.date() : dueDate.trim();
            LocalDate parsedDate;
            try {
                parsedDate = LocalDate.parse(nextDate);
            } catch (DateTimeParseException ex) {
                return "Invalid date format. Please use YYYY-MM-DD.";
            }

            String nextStatus;
            if (status == null || status.trim().isEmpty()) {
                if (existing.completed()) {
                    nextStatus = "Completed";
                } else {
                    nextStatus = parsedDate.isBefore(LocalDate.now(clock)) ? "Overdue" : "Active";
                }
            } else {
                String trimmedStatus = status.trim();
                if (!VALID_STATUSES.contains(trimmedStatus)) {
                    return "Invalid status '" + trimmedStatus + "'. Use Active, Completed, or Overdue.";
                }
                nextStatus = trimmedStatus;
            }

            ToDoItemDto updated = apiClient.updateToDoItem(id, nextName, parsedDate.toString(), nextStatus);
            return "Updated task id=" + updated.id() + ": '" + updated.name() + "' (due=" + updated.date()
                    + ", status=" + nextStatus + ").";
        } catch (RestClientException ex) {
            return "Could not update task id=" + id + ": " + ex.getMessage();
        }
    }

    @LlmTool(description = "Mark a to-do item as completed or incomplete by its ID.")
    public String setToDoItemCompletion(
            @LlmTool.Param(description = "Numeric ID of the to-do item") int id,
            @LlmTool.Param(description = "true to mark completed, false to mark active/overdue") boolean completed) {
        return updateToDoItem(id, "", "", completed ? "Completed" : "");
    }

    @LlmTool(description = "Delete a single to-do item by its ID.")
    public String deleteToDoItem(
            @LlmTool.Param(description = "Numeric ID of the to-do item to delete") int id) {
        try {
            apiClient.deleteToDoItem(id);
            return "Deleted task id=" + id + ".";
        } catch (RestClientException ex) {
            return "Could not delete task id=" + id + ": " + ex.getMessage();
        }
    }

    @LlmTool(description = "Delete all completed to-do items across all lists.")
    public String deleteCompletedToDoItems() {
        try {
            int deletedCount = apiClient.deleteCompletedToDoItems();
            return "Deleted " + deletedCount + " completed task(s).";
        } catch (RestClientException ex) {
            return "Could not delete completed tasks: " + ex.getMessage();
        }
    }

    private Optional<Integer> findGroupIdByName(String name) {
        return matchGroupId(apiClient.getToDoLists(), name);
    }

    private static Optional<Integer> matchGroupId(Map<Integer, String> groups, String name) {
        return groups.entrySet().stream()
                .filter(entry -> entry.getValue().equalsIgnoreCase(name))
                .map(Map.Entry::getKey)
                .findFirst();
    }

    private static String formatItem(ToDoItemDto item, Map<Integer, String> groups, LocalDate today) {
        String listName = resolveListName(item.belongsTo(), groups);
        String status;
        if (item.completed()) {
            status = "Completed";
        } else if (isOverdue(item.date(), today)) {
            status = "Overdue";
        } else {
            status = "Active";
        }
        return "[id=" + item.id() + "] " + item.name()
                + " | list=" + listName
                + " | due=" + item.date()
                + " | status=" + status;
    }

    private static String resolveListName(String belongsTo, Map<Integer, String> groups) {
        try {
            return groups.getOrDefault(Integer.parseInt(belongsTo), DEFAULT_GROUP_NAME);
        } catch (NumberFormatException ex) {
            return DEFAULT_GROUP_NAME;
        }
    }

    static boolean isOverdue(String dueDate, LocalDate today) {
        if (dueDate == null || dueDate.isBlank()) {
            return false;
        }
        try {
            return LocalDate.parse(dueDate).isBefore(today);
        } catch (DateTimeParseException ex) {
            return false;
        }
    }
}
