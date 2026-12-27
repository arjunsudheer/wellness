package com.arjunsudheer.api;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.arjunsudheer.api.dto.CreateToDoItemRequest;
import com.arjunsudheer.api.dto.CreateToDoListRequest;
import com.arjunsudheer.api.dto.ToDoItemDto;
import com.arjunsudheer.api.dto.ToDoListDto;
import com.arjunsudheer.api.dto.UpdateToDoItemRequest;
import com.arjunsudheer.api.dto.UpdateToDoListRequest;

@Service
public class ToDoService {

    static final int DEFAULT_GROUP_ID = 0;
    private static final Set<String> VALID_STATUSES = Set.of("Active", "Completed", "Overdue");

    private final ToDoRepository repository;

    public ToDoService(ToDoRepository repository) {
        this.repository = repository;
    }

    public Map<Integer, String> getToDoLists() {
        return repository.findAllGroups();
    }

    public List<ToDoItemDto> getToDoItems(Integer groupId) {
        if (groupId == null || groupId < 0) {
            return repository.findAllItems();
        }
        return repository.findItemsByGroup(groupId);
    }

    @Transactional
    public ToDoListDto createToDoList(CreateToDoListRequest request) {
        if (request == null) {
            throw new BadRequestException("Request body is required.");
        }
        String name = (request.name() == null || request.name().trim().isEmpty())
                ? "Untitled List"
                : request.name().trim();

        try {
            return repository.createGroup(name);
        } catch (DuplicateKeyException ex) {
            throw new ConflictException("A list named '" + name + "' already exists.");
        }
    }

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
            return new ToDoListDto(request.id(), name);
        } catch (DuplicateKeyException ex) {
            throw new ConflictException("A list named '" + name + "' already exists.");
        }
    }

    @Transactional
    public void deleteToDoList(int id) {
        if (id == DEFAULT_GROUP_ID) {
            throw new BadRequestException("Cannot delete the default To-Do Group.");
        }
        int deleted = repository.deleteGroup(id);
        if (deleted == 0) {
            throw new NotFoundException("To-Do Group not found.");
        }
    }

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
        String status = normalizeStatusForCreate(request.status());

        try {
            return repository.createItem(name, dueDate, status, request.belongsTo());
        } catch (DuplicateKeyException ex) {
            throw new ConflictException("A task named '" + name + "' already exists.");
        }
    }

    @Transactional
    public ToDoItemDto updateToDoItem(UpdateToDoItemRequest request) {
        if (request == null || request.id() == null) {
            throw new BadRequestException("Task id is required.");
        }
        String name = requireNonBlank(request.name(), "Task name is required.");
        LocalDate dueDate = parseDate(request.dueDate());
        String status = validateStatus(request.status());

        try {
            int updated = repository.updateItem(request.id(), name, dueDate, status);
            if (updated == 0) {
                throw new NotFoundException("To-Do List item not found.");
            }
            return repository.findItemById(request.id())
                    .orElse(new ToDoItemDto(request.id(), name, dueDate.toString(), "Completed".equals(status), ""));
        } catch (DuplicateKeyException ex) {
            throw new ConflictException("A task named '" + name + "' already exists.");
        }
    }

    @Transactional
    public void deleteToDoItem(int id) {
        int deleted = repository.deleteItem(id);
        if (deleted == 0) {
            throw new NotFoundException("To-Do List item not found.");
        }
    }

    @Transactional
    public int deleteCompletedToDoItems() {
        return repository.deleteCompletedItems();
    }

    private static String requireNonBlank(String value, String message) {
        if (value == null || value.trim().isEmpty()) {
            throw new BadRequestException(message);
        }
        return value.trim();
    }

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

    private static String normalizeStatusForCreate(String status) {
        if (status == null || status.trim().isEmpty()) {
            return "Active";
        }
        String trimmed = status.trim();
        return VALID_STATUSES.contains(trimmed) ? trimmed : "Active";
    }

    private static String validateStatus(String status) {
        if (status == null || !VALID_STATUSES.contains(status.trim())) {
            throw new BadRequestException("Invalid status value.");
        }
        return status.trim();
    }
}
