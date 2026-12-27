package com.arjunsudheer.api;

import java.sql.Date;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.arjunsudheer.api.dto.ToDoItemDto;
import com.arjunsudheer.api.dto.ToDoListDto;

@Repository
public class ToDoRepository {

    private final JdbcClient jdbcClient;

    public ToDoRepository(JdbcClient jdbcClient) {
        this.jdbcClient = jdbcClient;
    }

    public Map<Integer, String> findAllGroups() {
        List<ToDoListDto> groups = jdbcClient
                .sql("SELECT id, name FROM ToDoGroups ORDER BY id ASC")
                .query((rs, rowNum) -> new ToDoListDto(rs.getInt("id"), rs.getString("name")))
                .list();

        Map<Integer, String> result = new LinkedHashMap<>();
        for (ToDoListDto group : groups) {
            result.put(group.id(), group.name());
        }
        return result;
    }

    public Optional<Integer> findGroupIdByName(String name) {
        return jdbcClient
                .sql("SELECT id FROM ToDoGroups WHERE name = :name")
                .param("name", name)
                .query(Integer.class)
                .optional();
    }

    public boolean groupExists(int id) {
        Integer count = jdbcClient
                .sql("SELECT COUNT(*) FROM ToDoGroups WHERE id = :id")
                .param("id", id)
                .query(Integer.class)
                .single();
        return count != null && count > 0;
    }

    public ToDoListDto createGroup(String name) {
        Integer id = jdbcClient
                .sql("INSERT INTO ToDoGroups (name) VALUES (:name) RETURNING id")
                .param("name", name)
                .query(Integer.class)
                .single();
        return new ToDoListDto(id, name);
    }

    public int renameGroup(int id, String name) {
        return jdbcClient
                .sql("UPDATE ToDoGroups SET name = :name WHERE id = :id")
                .param("name", name)
                .param("id", id)
                .update();
    }

    public int deleteGroup(int id) {
        return jdbcClient
                .sql("DELETE FROM ToDoGroups WHERE id = :id")
                .param("id", id)
                .update();
    }

    public List<ToDoItemDto> findAllItems() {
        return jdbcClient
                .sql("SELECT id, name, dueDate, status, belongsTo FROM ToDoLists ORDER BY dueDate ASC, id ASC")
                .query(this::mapItem)
                .list();
    }

    public List<ToDoItemDto> findItemsByGroup(int groupId) {
        return jdbcClient
                .sql("SELECT id, name, dueDate, status, belongsTo FROM ToDoLists WHERE belongsTo = :groupId ORDER BY dueDate ASC, id ASC")
                .param("groupId", groupId)
                .query(this::mapItem)
                .list();
    }

    public Optional<ToDoItemDto> findItemById(int id) {
        return jdbcClient
                .sql("SELECT id, name, dueDate, status, belongsTo FROM ToDoLists WHERE id = :id")
                .param("id", id)
                .query(this::mapItem)
                .optional();
    }

    public ToDoItemDto createItem(String name, LocalDate dueDate, String status, int belongsTo) {
        Integer id = jdbcClient
                .sql("""
                        INSERT INTO ToDoLists (name, dueDate, status, belongsTo)
                        VALUES (:name, :dueDate, :status, :belongsTo)
                        RETURNING id
                        """)
                .param("name", name)
                .param("dueDate", Date.valueOf(dueDate))
                .param("status", status)
                .param("belongsTo", belongsTo)
                .query(Integer.class)
                .single();
        return new ToDoItemDto(id, name, dueDate.toString(), "Completed".equals(status), String.valueOf(belongsTo));
    }

    public int updateItem(int id, String name, LocalDate dueDate, String status) {
        return jdbcClient
                .sql("""
                        UPDATE ToDoLists
                        SET name = :name, dueDate = :dueDate, status = :status
                        WHERE id = :id
                        """)
                .param("name", name)
                .param("dueDate", Date.valueOf(dueDate))
                .param("status", status)
                .param("id", id)
                .update();
    }

    public int deleteItem(int id) {
        return jdbcClient
                .sql("DELETE FROM ToDoLists WHERE id = :id")
                .param("id", id)
                .update();
    }

    public int deleteCompletedItems() {
        return jdbcClient
                .sql("DELETE FROM ToDoLists WHERE status = 'Completed'")
                .update();
    }

    private ToDoItemDto mapItem(java.sql.ResultSet rs, int rowNum) throws java.sql.SQLException {
        Date dueDate = rs.getDate("dueDate");
        return new ToDoItemDto(
                rs.getInt("id"),
                rs.getString("name"),
                dueDate != null ? dueDate.toString() : "",
                "Completed".equals(rs.getString("status")),
                String.valueOf(rs.getInt("belongsTo")));
    }
}
