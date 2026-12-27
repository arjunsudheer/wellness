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

@RestController
public class ToDoListController {

    private final ToDoService toDoService;

    public ToDoListController(ToDoService toDoService) {
        this.toDoService = toDoService;
    }

    @GetMapping("/")
    public String index() {
        return "Backend is running and ToDoListController is active!";
    }

    @GetMapping("/getToDoLists")
    public ResponseEntity<Map<Integer, String>> getToDoLists() {
        return ResponseEntity.ok(toDoService.getToDoLists());
    }

    @GetMapping("/getToDoItems")
    public ResponseEntity<List<ToDoItemDto>> getToDoItems(
            @RequestParam(required = false) Integer id) {
        return ResponseEntity.ok(toDoService.getToDoItems(id));
    }

    @PostMapping("/addToDoList")
    public ResponseEntity<ToDoListDto> addToDoList(@RequestBody CreateToDoListRequest request) {
        ToDoListDto created = toDoService.createToDoList(request);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @PatchMapping("/updateToDoList")
    public ResponseEntity<ToDoListDto> updateToDoList(@RequestBody UpdateToDoListRequest request) {
        return ResponseEntity.ok(toDoService.renameToDoList(request));
    }

    @PostMapping("/addToDoItem")
    public ResponseEntity<ToDoItemDto> addToDoItem(@RequestBody CreateToDoItemRequest request) {
        ToDoItemDto created = toDoService.createToDoItem(request);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @PatchMapping("/updateToDoItem")
    public ResponseEntity<ToDoItemDto> updateToDoItem(@RequestBody UpdateToDoItemRequest request) {
        return ResponseEntity.ok(toDoService.updateToDoItem(request));
    }

    @DeleteMapping("/deleteToDoItem")
    public ResponseEntity<String> deleteToDoItem(@RequestParam int id) {
        toDoService.deleteToDoItem(id);
        return ResponseEntity.ok("To-Do List item deleted successfully.");
    }

    @DeleteMapping("/deleteCompletedToDoItems")
    public ResponseEntity<Map<String, Integer>> deleteCompletedToDoItems() {
        int deletedCount = toDoService.deleteCompletedToDoItems();
        return ResponseEntity.ok(Map.of("deletedCount", deletedCount));
    }

    @DeleteMapping("/deleteToDoList")
    public ResponseEntity<String> deleteToDoList(@RequestParam int id) {
        toDoService.deleteToDoList(id);
        return ResponseEntity.ok("To-Do Group deleted successfully.");
    }
}
