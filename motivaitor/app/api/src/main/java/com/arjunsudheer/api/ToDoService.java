package com.arjunsudheer.api;

import java.time.Clock;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.arjunsudheer.api.dto.CreateToDoItemRequest;
import com.arjunsudheer.api.dto.CreateToDoListRequest;
import com.arjunsudheer.api.dto.ToDoItemDto;
import com.arjunsudheer.api.dto.ToDoListDto;
import com.arjunsudheer.api.dto.UpdateToDoItemRequest;
import com.arjunsudheer.api.dto.UpdateToDoListRequest;

/**
 * Transactional business logic and input validation for to-do lists and items.
 */
@Service
public class ToDoService {

    private static final Logger log = LoggerFactory.getLogger(ToDoService.class);
    static final int DEFAULT_GROUP_ID = 0;
    private static final Set<String> VALID_STATUSES = Set.of("Active", "Completed", "Overdue");

    private final ToDoRepository repository;
    private final Clock clock;

    /**
     * Creates a new service backed by the given repository and timezone-aware clock.
     *
     * @param repository JDBC repository for persistence
     * @param clock      clock used when transitioning tasks to {@code Overdue}
     */
    public ToDoService(ToDoRepository repository, Clock clock) {
        this.repository = repository;
        this.clock = clock;
    }

    /**
     * Returns all to-do lists keyed by ID.
     *
     * @return map of list ID to list name
     */
    public Map<Integer, String> getToDoLists() {
        return repository.findAllGroups();
    }

    /**
     * Returns items for a specific list, or all items when {@code groupId} is {@code null}.
     *
     * @param groupId optional list ID filter
     * @return list of matching to-do items
     */
    public List<ToDoItemDto> getToDoItems(Integer groupId) {
        if (groupId == null) {
            return repository.findAllItems();
        }
        return repository.findItemsByGroup(groupId);
    }

    /**
     * Creates a new to-do list, defaulting blank names to {@code "Untitled List"}.
     *
     * @param request list creation payload
     * @return created list DTO
     * @throws BadRequestException if {@code request} is {@code null}
     * @throws ConflictException   if a list with the same name already exists
     */
    @Transactional
    public ToDoListDto createToDoList(CreateToDoListRequest request) {
        if (request == null) {
            throw new BadRequestException("Request body is required.");
        }
        String name = (request.name() == null || request.name().trim().isEmpty())
                ? "Untitled List"
                : request.name().trim();

        try {
            ToDoListDto created = repository.createGroup(name);
            log.info("Created list id={} name='{}'", created.id(), created.name());
            return created;
        } catch (DuplicateKeyException ex) {
            throw new ConflictException("A list named '" + name + "' already exists.");
        }
    }

    /**
     * Renames a non-default to-do list.
     *
     * @param request list rename payload
     * @return updated list DTO
     * @throws BadRequestException if the ID/name is missing or targets the default list
     * @throws NotFoundException   if the list does not exist
     * @throws ConflictException   if another list already uses the new name
     */
    @Transactional
    public ToDoListDto renameToDoList(UpdateToDoListRequest request) {
        if (request == null || request.id() == null) {
            throw new BadRequestException("List id is required.");
        }
        if (request.id() == DEFAULT_GROUP_ID) {
            throw new BadRequestException("Cannot rename the default To-Do Group.");
        }
        String name = requireNonBlank(request.name(), "List name is required.");

        try {
            int updated = repository.renameGroup(request.id(), name);
            if (updated == 0) {
                throw new NotFoundException("To-Do Group not found.");
            }
            log.info("Renamed list id={} to name='{}'", request.id(), name);
            return new ToDoListDto(request.id(), name);
        } catch (DuplicateKeyException ex) {
            throw new ConflictException("A list named '" + name + "' already exists.");
        }
    }

    /**
     * Deletes a non-default to-do list and all items belonging to it.
     *
     * @param id list identifier
     * @throws BadRequestException if {@code id} targets the default list
     * @throws NotFoundException   if the list does not exist
     */
    @Transactional
    public void deleteToDoList(int id) {
        if (id == DEFAULT_GROUP_ID) {
            throw new BadRequestException("Cannot delete the default To-Do Group.");
        }
        int deleted = repository.deleteGroup(id);
        if (deleted == 0) {
            throw new NotFoundException("To-Do Group not found.");
        }
        log.info("Deleted list id={}", id);
    }

    /**
     * Creates a new to-do item after validating its name, due date, owning list, and status.
     *
     * @param request item creation payload
     * @return created item DTO
     * @throws BadRequestException if required fields, date format, or status are invalid
     * @throws NotFoundException   if the target list does not exist
     * @throws ConflictException   if a task with the same name already exists
     */
    @Transactional
    public ToDoItemDto createToDoItem(CreateToDoItemRequest request) {
        if (request == null) {
            throw new BadRequestException("Request body is required.");
        }
        String name = requireNonBlank(request.name(), "Task name is required.");
        LocalDate dueDate = parseDate(request.dueDate());
        if (request.belongsTo() == null) {
            throw new BadRequestException("belongsTo group id is required.");
        }
        if (!repository.groupExists(request.belongsTo())) {
            throw new NotFoundException("To-Do Group not found.");
        }
        // Treat omitted/blank status as "Active", but reject unrecognized explicit values
        // rather than silently coercing typos.
        String status = (request.status() == null || request.status().trim().isEmpty())
                ? "Active"
                : validateStatus(request.status());

        try {
            ToDoItemDto created = repository.createItem(name, dueDate, status, request.belongsTo());
            log.info("Created task id={} name='{}' due={} status={} listId={}",
                    created.id(), created.name(), created.date(), created.status(), created.belongsTo());
            return created;
        } catch (DuplicateKeyException ex) {
            throw new ConflictException("A task named '" + name + "' already exists.");
        }
    }

    /**
     * Updates an existing to-do item's name, due date, and status atomically.
     *
     * @param request item update payload
     * @return updated item DTO
     * @throws BadRequestException if ID, name, date, or status are invalid
     * @throws NotFoundException   if the item does not exist
     * @throws ConflictException   if another task already uses the new name
     */
    @Transactional
    public ToDoItemDto updateToDoItem(UpdateToDoItemRequest request) {
        if (request == null || request.id() == null) {
            throw new BadRequestException("Task id is required.");
        }
        String name = requireNonBlank(request.name(), "Task name is required.");
        LocalDate dueDate = parseDate(request.dueDate());
        String status = validateStatus(request.status());

        try {
            ToDoItemDto updated = repository.updateItem(request.id(), name, dueDate, status)
                    .orElseThrow(() -> new NotFoundException("To-Do List item not found."));
            log.info("Updated task id={} name='{}' due={} status={}",
                    updated.id(), updated.name(), updated.date(), updated.status());
            return updated;
        } catch (DuplicateKeyException ex) {
            throw new ConflictException("A task named '" + name + "' already exists.");
        }
    }

    /**
     * Transitions all past-due {@code Active} tasks to {@code Overdue} based on the injected clock.
     *
     * @return number of tasks updated
     */
    @Transactional
    public int markOverdueTasks() {
        return repository.markOverdueItems(LocalDate.now(clock));
    }

    /**
     * Deletes a single to-do item by ID.
     *
     * @param id item identifier
     * @throws NotFoundException if the item does not exist
     */
    @Transactional
    public void deleteToDoItem(int id) {
        int deleted = repository.deleteItem(id);
        if (deleted == 0) {
            throw new NotFoundException("To-Do List item not found.");
        }
        log.info("Deleted task id={}", id);
    }

    /**
     * Deletes completed items within a single list, or across all lists when {@code groupId} is {@code null}.
     *
     * @param groupId optional owning list ID
     * @return number of completed items deleted
     * @throws NotFoundException if an explicit {@code groupId} does not exist
     */
    @Transactional
    public int deleteCompletedToDoItems(Integer groupId) {
        if (groupId != null && !repository.groupExists(groupId)) {
            throw new NotFoundException("To-Do Group not found.");
        }
        int deletedCount = repository.deleteCompletedItems(groupId);
        log.info("Deleted {} completed task(s) (listId={})", deletedCount, groupId == null ? "all" : groupId);
        return deletedCount;
    }

    // Trims accepted values so leading/trailing whitespace cannot create near-duplicate DB entries.
    private static String requireNonBlank(String value, String message) {
        if (value == null || value.trim().isEmpty()) {
            throw new BadRequestException(message);
        }
        return value.trim();
    }

    // Parse strictly as ISO-8601 YYYY-MM-DD so client/DB dates stay timezone-independent.
    private static LocalDate parseDate(String dueDate) {
        if (dueDate == null || dueDate.trim().isEmpty()) {
            throw new BadRequestException("Due date is required.");
        }
        try {
            return LocalDate.parse(dueDate.trim());
        } catch (DateTimeParseException ex) {
            throw new BadRequestException("Invalid date format. Use YYYY-MM-DD.");
        }
    }

    // Matches the PostgreSQL CHECK constraint on ToDoLists.status to return 400 instead of 500.
    private static String validateStatus(String status) {
        if (status == null || !VALID_STATUSES.contains(status.trim())) {
            throw new BadRequestException("Invalid status value.");
        }
        return status.trim();
    }
}
