package com.arjunsudheer.agent;

import java.time.Clock;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import com.arjunsudheer.agent.dto.ToDoItemDto;
import com.arjunsudheer.agent.dto.ToDoListDto;
import com.embabel.agent.api.annotation.LlmTool;

/**
 * Embabel {@link LlmTool} adapter exposing full CRUD operations on to-do lists and items
 * directly over the core API's scoped REST endpoints (no direct database credentials or access).
 */
@Component
public class ToDoTools {

    private static final Logger log = LoggerFactory.getLogger(ToDoTools.class);
    private static final String DEFAULT_GROUP_NAME = "My Tasks";
    private static final int DEFAULT_GROUP_ID = 0;
    private static final Set<String> VALID_STATUSES = Set.of("Active", "Completed", "Overdue");

    private record CreateGroupRequest(String name) {}
    private record RenameGroupRequest(int id, String name) {}
    private record CreateItemRequest(String name, String dueDate, String status, int belongsTo) {}
    private record UpdateItemRequest(int id, String name, String dueDate, String status) {}

    private record GroupResolution(Integer id, String error) {
        static GroupResolution ok(int id) {
            return new GroupResolution(id, null);
        }

        static GroupResolution fail(String error) {
            return new GroupResolution(null, error);
        }
    }

    private final RestClient restClient;
    private final Clock clock;

    /**
     * Creates a tool adapter targeting the core API over the internal Docker network.
     *
     * @param apiBaseUrl base URL of the core API service
     * @param clock      clock used for default due dates and status derivation on writes
     */
    @Autowired
    public ToDoTools(
            @Value("${app.api.base-url:http://localhost:8080}") String apiBaseUrl,
            Clock clock) {
        this(buildDefaultRestClient(apiBaseUrl), clock);
    }

    // Package-private seam allows unit tests to bind MockRestServiceServer without starting HTTP.
    ToDoTools(RestClient restClient, Clock clock) {
        this.restClient = restClient;
        this.clock = clock;
    }

    /**
     * Lists all to-do lists with their IDs and names.
     *
     * @return newline-delimited list summary or error text for the LLM
     */
    @LlmTool(description = "List all to-do lists (groups) with their IDs and names.")
    public String listToDoGroups() {
        try {
            Map<Integer, String> groups = fetchGroups();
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

    /**
     * Creates a new to-do list, defaulting blank names to {@code "Untitled List"}.
     *
     * @param name desired name of the new list
     * @return confirmation or error text for the LLM
     */
    @LlmTool(description = "Create a new to-do list (group).")
    public String addToDoGroup(
            @LlmTool.Param(description = "Name of the new to-do list") String name) {
        String normalized = (name == null || name.trim().isEmpty()) ? "Untitled List" : name.trim();
        try {
            ToDoListDto created = restClient.post()
                    .uri("/addToDoList")
                    .body(new CreateGroupRequest(normalized))
                    .retrieve()
                    .body(ToDoListDto.class);
            return "Created list '" + created.name() + "' (id=" + created.id() + ").";
        } catch (RestClientException ex) {
            return "Could not create list '" + normalized + "': " + ex.getMessage();
        }
    }

    /**
     * Renames an existing non-default to-do list.
     *
     * @param currentName current name of the list
     * @param newName     new name for the list
     * @return confirmation or error text for the LLM
     */
    @LlmTool(description = "Rename an existing to-do list (group). Cannot rename the default 'My Tasks' list.")
    public String renameToDoGroup(
            @LlmTool.Param(description = "Current name of the list to rename") String currentName,
            @LlmTool.Param(description = "New name for the list") String newName) {
        if (newName == null || newName.trim().isEmpty()) {
            return "New list name is required.";
        }
        try {
            GroupResolution resolution = resolveMutableGroupId(currentName, "rename", "Current list name is required.");
            if (resolution.error() != null) {
                return resolution.error();
            }
            ToDoListDto updated = restClient.patch()
                    .uri("/updateToDoList")
                    .body(new RenameGroupRequest(resolution.id(), newName.trim()))
                    .retrieve()
                    .body(ToDoListDto.class);
            return "Renamed list '" + currentName.trim() + "' to '" + updated.name() + "'.";
        } catch (RestClientException ex) {
            return "Could not rename list '" + currentName.trim() + "': " + ex.getMessage();
        }
    }

    /**
     * Deletes an existing non-default to-do list and its tasks.
     *
     * @param name name of the list to delete
     * @return confirmation or error text for the LLM
     */
    @LlmTool(description = "Delete a to-do list (group) and its tasks by name. Cannot delete 'My Tasks'.")
    public String deleteToDoGroup(
            @LlmTool.Param(description = "Name of the list to delete") String name) {
        try {
            GroupResolution resolution = resolveMutableGroupId(name, "delete", "List name is required.");
            if (resolution.error() != null) {
                return resolution.error();
            }
            restClient.delete()
                    .uri(uriBuilder -> uriBuilder.path("/deleteToDoList").queryParam("id", resolution.id()).build())
                    .retrieve()
                    .toBodilessEntity();
            return "Deleted list '" + name.trim() + "'.";
        } catch (RestClientException ex) {
            return "Could not delete list '" + name.trim() + "': " + ex.getMessage();
        }
    }

    /**
     * Lists to-do items across all lists or filtered by list name.
     *
     * @param belongsTo optional list name filter, or empty/null for all lists
     * @return formatted task lines displaying the core API's persisted status
     */
    @LlmTool(description = "List to-do items with their ID, name, due date, completion status, and list name. Pass an empty string for belongsTo to list items across all groups.")
    public String listToDoItems(
            @LlmTool.Param(description = "Optional list name to filter by, or empty string for all lists", required = false) String belongsTo) {
        try {
            Map<Integer, String> groups = fetchGroups();
            List<ToDoItemDto> items;
            if (belongsTo == null || belongsTo.trim().isEmpty()) {
                items = fetchAllItems();
            } else {
                Optional<Integer> groupId = matchGroupId(groups, belongsTo.trim());
                if (groupId.isEmpty()) {
                    return "List '" + belongsTo.trim() + "' was not found.";
                }
                items = fetchItemsByGroup(groupId.get());
            }

            if (items.isEmpty()) {
                return "No to-do items found.";
            }

            return items.stream()
                    .map(item -> formatItem(item, groups))
                    .collect(Collectors.joining("\n"));
        } catch (RestClientException ex) {
            return "Error fetching to-do items: " + ex.getMessage();
        }
    }

    /**
     * Adds a new to-do item, defaulting {@code dueDate} to today and {@code belongsTo} to {@code "My Tasks"}.
     *
     * @param name      task name
     * @param dueDate   optional ISO-8601 due date ({@code YYYY-MM-DD})
     * @param belongsTo optional target list name; returns a not-found message if explicitly named list is missing
     * @return confirmation or error text for the LLM
     */
    @LlmTool(description = "Add a new to-do item. Defaults dueDate to today and belongsTo to 'My Tasks' if omitted.")
    public String addToDoItem(
            @LlmTool.Param(description = "Name of the to-do item") String name,
            @LlmTool.Param(description = "Due date in YYYY-MM-DD format, or empty for today", required = false) String dueDate,
            @LlmTool.Param(description = "Name of the list the item belongs to, or empty for 'My Tasks'", required = false) String belongsTo) {
        if (name == null || name.trim().isEmpty()) {
            return "Task name is required.";
        }
        LocalDate today = LocalDate.now(clock);
        LocalDate parsedDate;
        try {
            parsedDate = (dueDate == null || dueDate.trim().isEmpty())
                    ? today
                    : LocalDate.parse(dueDate.trim());
        } catch (DateTimeParseException ex) {
            return "Invalid date format. Please use YYYY-MM-DD.";
        }

        try {
            int groupId;
            if (belongsTo == null || belongsTo.trim().isEmpty()) {
                groupId = DEFAULT_GROUP_ID;
            } else {
                String targetGroup = belongsTo.trim();
                Optional<Integer> found = matchGroupId(fetchGroups(), targetGroup);
                if (found.isEmpty()) {
                    return "List '" + targetGroup + "' was not found.";
                }
                groupId = found.get();
            }
            String status = deriveStatus(false, parsedDate, today);
            ToDoItemDto created = restClient.post()
                    .uri("/addToDoItem")
                    .body(new CreateItemRequest(name.trim(), parsedDate.toString(), status, groupId))
                    .retrieve()
                    .body(ToDoItemDto.class);
            return "Created task '" + created.name() + "' (id=" + created.id() + ", due=" + created.date() + ").";
        } catch (RestClientException ex) {
            return "Could not create task '" + name.trim() + "': " + ex.getMessage();
        }
    }

    /**
     * Partially updates an existing to-do item; blank/null fields preserve current values.
     *
     * @param id      item identifier
     * @param name    optional new task name
     * @param dueDate optional new due date ({@code YYYY-MM-DD})
     * @param status  optional new status ({@code Active}, {@code Completed}, or {@code Overdue})
     * @return confirmation or error text for the LLM
     */
    @LlmTool(description = "Update an existing to-do item's name, due date (YYYY-MM-DD), and/or status ('Active', 'Completed', or 'Overdue'). Leave any field empty to keep its current value.")
    public String updateToDoItem(
            @LlmTool.Param(description = "Numeric ID of the to-do item to update") int id,
            @LlmTool.Param(description = "New task name, or empty to keep current name", required = false) String name,
            @LlmTool.Param(description = "New due date in YYYY-MM-DD format, or empty to keep current date", required = false) String dueDate,
            @LlmTool.Param(description = "New status: Active, Completed, or Overdue, or empty to keep current status", required = false) String status) {
        String normalizedStatus = null;
        if (status != null && !status.trim().isEmpty()) {
            normalizedStatus = status.trim();
            if (!VALID_STATUSES.contains(normalizedStatus)) {
                return "Invalid status '" + normalizedStatus + "'. Use Active, Completed, or Overdue.";
            }
        }
        return saveItemUpdate(id, name, dueDate, normalizedStatus, null);
    }

    /**
     * Marks a to-do item completed or incomplete by ID.
     *
     * @param id        item identifier
     * @param completed {@code true} to mark completed, {@code false} to revert to {@code Active}/{@code Overdue}
     * @return confirmation or error text for the LLM
     */
    @LlmTool(description = "Mark a to-do item as completed or incomplete by its ID.")
    public String setToDoItemCompletion(
            @LlmTool.Param(description = "Numeric ID of the to-do item") int id,
            @LlmTool.Param(description = "true to mark completed, false to mark active/overdue") boolean completed) {
        return saveItemUpdate(id, null, null, null, completed);
    }

    /**
     * Deletes a single to-do item by ID.
     *
     * @param id item identifier
     * @return confirmation or error text for the LLM
     */
    @LlmTool(description = "Delete a single to-do item by its ID.")
    public String deleteToDoItem(
            @LlmTool.Param(description = "Numeric ID of the to-do item to delete") int id) {
        try {
            restClient.delete()
                    .uri(uriBuilder -> uriBuilder.path("/deleteToDoItem").queryParam("id", id).build())
                    .retrieve()
                    .toBodilessEntity();
            return "Deleted task id=" + id + ".";
        } catch (RestClientException ex) {
            return "Could not delete task id=" + id + ": " + ex.getMessage();
        }
    }

    /**
     * Deletes all completed to-do items across all lists.
     *
     * @return confirmation with deletion count or error text for the LLM
     */
    @LlmTool(description = "Delete all completed to-do items across all lists.")
    public String deleteCompletedToDoItems() {
        try {
            Map<String, Integer> body = restClient.delete()
                    .uri("/deleteCompletedToDoItems")
                    .retrieve()
                    .body(new ParameterizedTypeReference<>() {});
            int deletedCount = body == null ? 0 : body.getOrDefault("deletedCount", 0);
            return "Deleted " + deletedCount + " completed task(s).";
        } catch (RestClientException ex) {
            return "Could not delete completed tasks: " + ex.getMessage();
        }
    }

    private static RestClient buildDefaultRestClient(String apiBaseUrl) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(5_000);
        factory.setReadTimeout(15_000);
        return RestClient.builder()
                .baseUrl(apiBaseUrl)
                .requestFactory(factory)
                .requestInterceptor((request, body, execution) -> {
                    String traceId = MDC.get("traceId");
                    if (traceId != null && !traceId.isBlank()) {
                        request.getHeaders().set("X-Trace-Id", traceId);
                    }
                    log.debug("Tool HTTP {} {}", request.getMethod(), request.getURI());
                    return execution.execute(request, body);
                })
                .build();
    }

    private Map<Integer, String> fetchGroups() {
        Map<Integer, String> lists = restClient.get()
                .uri("/getToDoLists")
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});
        return lists == null ? Collections.emptyMap() : lists;
    }

    private List<ToDoItemDto> fetchAllItems() {
        ToDoItemDto[] items = restClient.get()
                .uri("/getToDoItems")
                .retrieve()
                .body(ToDoItemDto[].class);
        return items == null ? List.of() : Arrays.asList(items);
    }

    private List<ToDoItemDto> fetchItemsByGroup(int groupId) {
        ToDoItemDto[] items = restClient.get()
                .uri(uriBuilder -> uriBuilder.path("/getToDoItems").queryParam("id", groupId).build())
                .retrieve()
                .body(ToDoItemDto[].class);
        return items == null ? List.of() : Arrays.asList(items);
    }

    // Separate `completedOverride` from `validatedStatus` so uncompleting a task explicitly
    // recomputes Active vs. Overdue rather than overloading blank status strings to mean "keep current".
    private String saveItemUpdate(
            int id,
            String name,
            String dueDate,
            String validatedStatus,
            Boolean completedOverride) {
        try {
            Optional<ToDoItemDto> existingOpt = fetchAllItems().stream()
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

            String nextStatus = validatedStatus != null
                    ? validatedStatus
                    : deriveStatus(
                            completedOverride != null ? completedOverride : "Completed".equals(existing.status()),
                            parsedDate,
                            LocalDate.now(clock));

            ToDoItemDto updated = restClient.patch()
                    .uri("/updateToDoItem")
                    .body(new UpdateItemRequest(id, nextName, parsedDate.toString(), nextStatus))
                    .retrieve()
                    .body(ToDoItemDto.class);
            return "Updated task id=" + updated.id() + ": '" + updated.name() + "' (due=" + updated.date()
                    + ", status=" + nextStatus + ").";
        } catch (RestClientException ex) {
            return "Could not update task id=" + id + ": " + ex.getMessage();
        }
    }

    // Shared guard enforces existence and protects the seeded default list across rename/delete.
    private GroupResolution resolveMutableGroupId(String rawName, String action, String blankMessage) {
        if (rawName == null || rawName.trim().isEmpty()) {
            return GroupResolution.fail(blankMessage);
        }
        String trimmed = rawName.trim();
        Optional<Integer> groupId = matchGroupId(fetchGroups(), trimmed);
        if (groupId.isEmpty()) {
            return GroupResolution.fail("List '" + trimmed + "' was not found.");
        }
        if (groupId.get() == DEFAULT_GROUP_ID) {
            return GroupResolution.fail("Cannot " + action + " the default '" + DEFAULT_GROUP_NAME + "' list.");
        }
        return GroupResolution.ok(groupId.get());
    }

    // Case-insensitive match makes natural-language list references forgiving for local models.
    private static Optional<Integer> matchGroupId(Map<Integer, String> groups, String name) {
        return groups.entrySet().stream()
                .filter(entry -> entry.getValue().equalsIgnoreCase(name))
                .map(Map.Entry::getKey)
                .findFirst();
    }

    // Display the persisted status from the core API directly so reads stay consistent with
    // the midnight/startup status refresh job instead of recomputing overdue state here.
    private static String formatItem(ToDoItemDto item, Map<Integer, String> groups) {
        String listName = groups.getOrDefault(item.belongsTo(), DEFAULT_GROUP_NAME);
        return "[id=" + item.id() + "] " + item.name()
                + " | list=" + listName
                + " | due=" + item.date()
                + " | status=" + item.status();
    }

    // Used only on write paths (create/update/uncomplete) when choosing the initial status to persist.
    private static String deriveStatus(boolean completed, LocalDate dueDate, LocalDate today) {
        if (completed) {
            return "Completed";
        }
        return (dueDate != null && dueDate.isBefore(today)) ? "Overdue" : "Active";
    }
}
