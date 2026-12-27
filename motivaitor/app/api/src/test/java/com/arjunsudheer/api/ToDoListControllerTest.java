package com.arjunsudheer.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import com.arjunsudheer.api.dto.ToDoItemDto;
import com.arjunsudheer.api.dto.ToDoListDto;

@WebMvcTest(ToDoListController.class)
class ToDoListControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private ToDoService toDoService;

    @Test
    void indexReturnsHealthMessage() throws Exception {
        mockMvc.perform(get("/"))
                .andExpect(status().isOk())
                .andExpect(content().string("Backend is running and ToDoListController is active!"));
    }

    @Test
    void getToDoListsReturnsMap() throws Exception {
        when(toDoService.getToDoLists()).thenReturn(Map.of(0, "My Tasks"));

        mockMvc.perform(get("/getToDoLists"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.0").value("My Tasks"));
    }

    @Test
    void getToDoItemsReturnsItems() throws Exception {
        when(toDoService.getToDoItems(0))
                .thenReturn(List.of(new ToDoItemDto(1, "Write tests", "2099-12-31", false, "0")));

        mockMvc.perform(get("/getToDoItems").param("id", "0"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(1))
                .andExpect(jsonPath("$[0].name").value("Write tests"))
                .andExpect(jsonPath("$[0].completed").value(false));
    }

    @Test
    void addToDoListReturnsCreatedDto() throws Exception {
        when(toDoService.createToDoList(any())).thenReturn(new ToDoListDto(1, "Work"));

        mockMvc.perform(post("/addToDoList")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Work\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(1))
                .andExpect(jsonPath("$.name").value("Work"));
    }

    @Test
    void addToDoListReturnsConflictOnDuplicate() throws Exception {
        when(toDoService.createToDoList(any())).thenThrow(new ConflictException("Duplicate list"));

        mockMvc.perform(post("/addToDoList")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Work\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("Duplicate list"));
    }

    @Test
    void updateToDoListReturnsRenamedDto() throws Exception {
        when(toDoService.renameToDoList(any())).thenReturn(new ToDoListDto(1, "Projects"));

        mockMvc.perform(patch("/updateToDoList")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"id\":1,\"name\":\"Projects\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Projects"));
    }

    @Test
    void addToDoItemReturnsCreated() throws Exception {
        when(toDoService.createToDoItem(any()))
                .thenReturn(new ToDoItemDto(5, "Read docs", "2099-01-01", false, "0"));

        mockMvc.perform(post("/addToDoItem")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Read docs\",\"dueDate\":\"2099-01-01\",\"status\":\"Active\",\"belongsTo\":0}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(5));
    }

    @Test
    void updateToDoItemReturnsBadRequestOnValidationError() throws Exception {
        when(toDoService.updateToDoItem(any())).thenThrow(new BadRequestException("Invalid date format."));

        mockMvc.perform(patch("/updateToDoItem")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"id\":1,\"name\":\"Task\",\"dueDate\":\"bad\",\"status\":\"Active\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Invalid date format."));
    }

    @Test
    void deleteToDoItemReturnsNotFoundWhenMissing() throws Exception {
        doThrow(new NotFoundException("Not found")).when(toDoService).deleteToDoItem(99);

        mockMvc.perform(delete("/deleteToDoItem").param("id", "99"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("Not found"));
    }

    @Test
    void deleteCompletedToDoItemsReturnsCount() throws Exception {
        when(toDoService.deleteCompletedToDoItems()).thenReturn(2);

        mockMvc.perform(delete("/deleteCompletedToDoItems"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.deletedCount").value(2));
    }

    @Test
    void deleteToDoListReturnsOk() throws Exception {
        mockMvc.perform(delete("/deleteToDoList").param("id", "1"))
                .andExpect(status().isOk());
    }
}
