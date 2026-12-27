package com.arjunsudheer.agent;

import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import com.arjunsudheer.agent.dto.ToDoItemDto;
import com.arjunsudheer.agent.dto.ToDoListDto;

/**
 * Scoped HTTP client allowing the sandboxed agent to interact exclusively with
 * the core API's to-do endpoints (no direct database credentials or access).
 */
@Component
public class ToDoApiClient {

    private final RestClient restClient;

    public ToDoApiClient(@Value("${app.api.base-url:http://localhost:8080}") String apiBaseUrl) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(5_000);
        factory.setReadTimeout(15_000);
        this.restClient = RestClient.builder()
                .baseUrl(apiBaseUrl)
                .requestFactory(factory)
                .build();
    }

    public Map<Integer, String> getToDoLists() {
        Map<String, String> raw = restClient.get()
                .uri("/getToDoLists")
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});
        if (raw == null) {
            return Collections.emptyMap();
        }
        Map<Integer, String> lists = new LinkedHashMap<>();
        raw.forEach((key, value) -> lists.put(Integer.parseInt(key), value));
        return lists;
    }

    public ToDoListDto addToDoList(String name) {
        return restClient.post()
                .uri("/addToDoList")
                .body(Map.of("name", name))
                .retrieve()
                .body(ToDoListDto.class);
    }

    public ToDoListDto renameToDoList(int id, String name) {
        return restClient.patch()
                .uri("/updateToDoList")
                .body(Map.of("id", id, "name", name))
                .retrieve()
                .body(ToDoListDto.class);
    }

    public void deleteToDoList(int id) {
        restClient.delete()
                .uri(uriBuilder -> uriBuilder.path("/deleteToDoList").queryParam("id", id).build())
                .retrieve()
                .toBodilessEntity();
    }

    public List<ToDoItemDto> getAllToDoItems() {
        ToDoItemDto[] items = restClient.get()
                .uri("/getToDoItems")
                .retrieve()
                .body(ToDoItemDto[].class);
        return items == null ? List.of() : Arrays.asList(items);
    }

    public List<ToDoItemDto> getToDoItemsByGroup(int groupId) {
        ToDoItemDto[] items = restClient.get()
                .uri(uriBuilder -> uriBuilder.path("/getToDoItems").queryParam("id", groupId).build())
                .retrieve()
                .body(ToDoItemDto[].class);
        return items == null ? List.of() : Arrays.asList(items);
    }

    public ToDoItemDto addToDoItem(String name, String dueDate, String status, int belongsTo) {
        return restClient.post()
                .uri("/addToDoItem")
                .body(Map.of(
                        "name", name,
                        "dueDate", dueDate,
                        "status", status,
                        "belongsTo", belongsTo))
                .retrieve()
                .body(ToDoItemDto.class);
    }

    public ToDoItemDto updateToDoItem(int id, String name, String dueDate, String status) {
        return restClient.patch()
                .uri("/updateToDoItem")
                .body(Map.of(
                        "id", id,
                        "name", name,
                        "dueDate", dueDate,
                        "status", status))
                .retrieve()
                .body(ToDoItemDto.class);
    }

    public void deleteToDoItem(int id) {
        restClient.delete()
                .uri(uriBuilder -> uriBuilder.path("/deleteToDoItem").queryParam("id", id).build())
                .retrieve()
                .toBodilessEntity();
    }

    public int deleteCompletedToDoItems() {
        Map<String, Integer> body = restClient.delete()
                .uri("/deleteCompletedToDoItems")
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});
        return body == null ? 0 : body.getOrDefault("deletedCount", 0);
    }
}
