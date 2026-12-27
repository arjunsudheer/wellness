package com.arjunsudheer.api;

import java.util.List;
import java.util.Map;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.arjunsudheer.api.dto.CreateToDoItemRequest;
import com.arjunsudheer.api.dto.CreateToDoListRequest;
import com.arjunsudheer.api.dto.ToDoItemDto;
import com.arjunsudheer.api.dto.ToDoListDto;
import com.arjunsudheer.api.dto.UpdateToDoItemRequest;
import com.arjunsudheer.api.dto.UpdateToDoListRequest;

/**
 * REST endpoints for CRUD operations on to-do lists and items.
 */
@RestController
public class ToDoListController {

    private final ToDoService toDoService;

    /**
     * Creates a controller delegating to {@link ToDoService}.
     *
     * @param toDoService service implementing validation and persistence
     */
    public ToDoListController(ToDoService toDoService) {
        this.toDoService = toDoService;
    }

    /**
     * Lists all to-do groups keyed by ID.
     *
     * @return HTTP {@code 200} with map of list ID to name
     */
    @GetMapping("/getToDoLists")
    public ResponseEntity<Map<Integer, String>> getToDoLists() {
        return ResponseEntity.ok(toDoService.getToDoLists());
    }

    /**
     * Lists to-do items, optionally filtered to a single list.
     *
     * @param id optional list ID; omit or pass negative to fetch all lists
     * @return HTTP {@code 200} with matching items
     */
    @GetMapping("/getToDoItems")
    public ResponseEntity<List<ToDoItemDto>> getToDoItems(
            @RequestParam(required = false) Integer id) {
        return ResponseEntity.ok(toDoService.getToDoItems(id));
    }

    /**
     * Creates a new to-do list.
     *
     * @param request list creation payload
     * @return HTTP {@code 201} with the created list
     */
    @PostMapping("/addToDoList")
    public ResponseEntity<ToDoListDto> addToDoList(@RequestBody CreateToDoListRequest request) {
        ToDoListDto created = toDoService.createToDoList(request);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    /**
     * Renames an existing non-default to-do list.
     *
     * @param request list rename payload
     * @return HTTP {@code 200} with the updated list
     */
    @PatchMapping("/updateToDoList")
    public ResponseEntity<ToDoListDto> updateToDoList(@RequestBody UpdateToDoListRequest request) {
        return ResponseEntity.ok(toDoService.renameToDoList(request));
    }

    /**
     * Creates a new to-do item.
     *
     * @param request item creation payload
     * @return HTTP {@code 201} with the created item
     */
    @PostMapping("/addToDoItem")
    public ResponseEntity<ToDoItemDto> addToDoItem(@RequestBody CreateToDoItemRequest request) {
        ToDoItemDto created = toDoService.createToDoItem(request);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    /**
     * Updates an existing to-do item.
     *
     * @param request item update payload
     * @return HTTP {@code 200} with the updated item
     */
    @PatchMapping("/updateToDoItem")
    public ResponseEntity<ToDoItemDto> updateToDoItem(@RequestBody UpdateToDoItemRequest request) {
        return ResponseEntity.ok(toDoService.updateToDoItem(request));
    }

    /**
     * Deletes a single to-do item by ID.
     *
     * @param id item identifier
     * @return HTTP {@code 200} confirmation message
     */
    @DeleteMapping("/deleteToDoItem")
    public ResponseEntity<String> deleteToDoItem(@RequestParam int id) {
        toDoService.deleteToDoItem(id);
        return ResponseEntity.ok("To-Do List item deleted successfully.");
    }

    /**
     * Deletes completed to-do items for a specific list or globally when {@code id} is omitted.
     *
     * @param id optional list ID to scope deletion
     * @return HTTP {@code 200} with {@code deletedCount}
     */
    @DeleteMapping("/deleteCompletedToDoItems")
    public ResponseEntity<Map<String, Integer>> deleteCompletedToDoItems(
            @RequestParam(required = false) Integer id) {
        int deletedCount = toDoService.deleteCompletedToDoItems(id);
        return ResponseEntity.ok(Map.of("deletedCount", deletedCount));
    }

    /**
     * Deletes a non-default to-do list and all of its tasks.
     *
     * @param id list identifier
     * @return HTTP {@code 200} confirmation message
     */
    @DeleteMapping("/deleteToDoList")
    public ResponseEntity<String> deleteToDoList(@RequestParam int id) {
        toDoService.deleteToDoList(id);
        return ResponseEntity.ok("To-Do Group deleted successfully.");
    }
}
