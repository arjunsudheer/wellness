package com.arjunsudheer.api;

import java.sql.Date;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.arjunsudheer.api.dto.ToDoItemDto;
import com.arjunsudheer.api.dto.ToDoListDto;

/**
 * JDBC data-access layer for {@code ToDoGroups} and {@code ToDoLists} tables in PostgreSQL.
 */
@Repository
public class ToDoRepository {

    private final JdbcClient jdbcClient;

    /**
     * Creates a repository backed by Spring's {@link JdbcClient}.
     *
     * @param jdbcClient JDBC client connected to PostgreSQL
     */
    public ToDoRepository(JdbcClient jdbcClient) {
        this.jdbcClient = jdbcClient;
    }

    /**
     * Fetches all to-do lists ordered by ID.
     *
     * @return insertion-ordered map of list ID to list name
     */
    public Map<Integer, String> findAllGroups() {
        Map<Integer, String> result = new LinkedHashMap<>();
        jdbcClient
                .sql("SELECT id, name FROM ToDoGroups ORDER BY id ASC")
                .query(rs -> {
                    result.put(rs.getInt("id"), rs.getString("name"));
                });
        return result;
    }

    /**
     * Checks whether a to-do list with the given ID exists.
     *
     * @param id list identifier
     * @return {@code true} if the list exists
     */
    public boolean groupExists(int id) {
        Integer count = jdbcClient
                .sql("SELECT COUNT(*) FROM ToDoGroups WHERE id = :id")
                .param("id", id)
                .query(Integer.class)
                .single();
        return count != null && count > 0;
    }

    /**
     * Inserts a new to-do list and returns it with its database-generated ID.
     *
     * @param name unique list name
     * @return created list DTO
     */
    public ToDoListDto createGroup(String name) {
        Integer id = jdbcClient
                .sql("INSERT INTO ToDoGroups (name) VALUES (:name) RETURNING id")
                .param("name", name)
                .query(Integer.class)
                .single();
        return new ToDoListDto(id, name);
    }

    /**
     * Renames an existing to-do list.
     *
     * @param id   list identifier
     * @param name new unique list name
     * @return number of rows updated ({@code 0} if not found)
     */
    public int renameGroup(int id, String name) {
        return jdbcClient
                .sql("UPDATE ToDoGroups SET name = :name WHERE id = :id")
                .param("name", name)
                .param("id", id)
                .update();
    }

    /**
     * Deletes a to-do list (cascading to its items via the foreign key constraint).
     *
     * @param id list identifier
     * @return number of rows deleted ({@code 0} if not found)
     */
    public int deleteGroup(int id) {
        return jdbcClient
                .sql("DELETE FROM ToDoGroups WHERE id = :id")
                .param("id", id)
                .update();
    }

    /**
     * Fetches all to-do items across all lists ordered by due date and ID.
     *
     * @return ordered list of items
     */
    public List<ToDoItemDto> findAllItems() {
        return jdbcClient
                .sql("SELECT id, name, dueDate, status, belongsTo FROM ToDoLists ORDER BY dueDate ASC, id ASC")
                .query(this::mapItem)
                .list();
    }

    /**
     * Fetches all to-do items belonging to a single list ordered by due date and ID.
     *
     * @param groupId owning list identifier
     * @return ordered list of items in that list
     */
    public List<ToDoItemDto> findItemsByGroup(int groupId) {
        return jdbcClient
                .sql("SELECT id, name, dueDate, status, belongsTo FROM ToDoLists WHERE belongsTo = :groupId ORDER BY dueDate ASC, id ASC")
                .param("groupId", groupId)
                .query(this::mapItem)
                .list();
    }

    /**
     * Inserts a new to-do item and returns the created DTO.
     *
     * @param name      unique task name
     * @param dueDate   due date
     * @param status    persisted task status ({@code Active}, {@code Completed}, or {@code Overdue})
     * @param belongsTo owning list identifier
     * @return created item DTO
     */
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
        return new ToDoItemDto(id, name, dueDate.toString(), "Completed".equals(status), status, String.valueOf(belongsTo));
    }

    /**
     * Updates an existing to-do item atomically using {@code UPDATE ... RETURNING}.
     *
     * @param id      item identifier
     * @param name    new unique task name
     * @param dueDate new due date
     * @param status  new persisted status
     * @return updated item DTO, or empty if no row matched {@code id}
     */
    public Optional<ToDoItemDto> updateItem(int id, String name, LocalDate dueDate, String status) {
        return jdbcClient
                .sql("""
                        UPDATE ToDoLists
                        SET name = :name, dueDate = :dueDate, status = :status
                        WHERE id = :id
                        RETURNING id, name, dueDate, status, belongsTo
                        """)
                .param("name", name)
                .param("dueDate", Date.valueOf(dueDate))
                .param("status", status)
                .param("id", id)
                .query(this::mapItem)
                .optional();
    }

    /**
     * Transitions {@code Active} items whose due date is strictly before {@code today}
     * to {@code Overdue}.
     *
     * @param today reference local date (items due on {@code today} remain {@code Active})
     * @return number of rows transitioned to {@code Overdue}
     */
    public int markOverdueItems(LocalDate today) {
        return jdbcClient
                .sql("""
                        UPDATE ToDoLists
                        SET status = 'Overdue'
                        WHERE status = 'Active' AND dueDate < :today
                        """)
                .param("today", Date.valueOf(today))
                .update();
    }

    /**
     * Deletes a single to-do item by ID.
     *
     * @param id item identifier
     * @return number of rows deleted ({@code 0} if not found)
     */
    public int deleteItem(int id) {
        return jdbcClient
                .sql("DELETE FROM ToDoLists WHERE id = :id")
                .param("id", id)
                .update();
    }

    /**
     * Deletes completed items globally or within a single list.
     *
     * @param groupId optional list ID; when {@code null}, deletes completed items across all lists
     * @return number of completed items deleted
     */
    public int deleteCompletedItems(Integer groupId) {
        if (groupId == null) {
            return jdbcClient
                    .sql("DELETE FROM ToDoLists WHERE status = 'Completed'")
                    .update();
        }
        return jdbcClient
                .sql("DELETE FROM ToDoLists WHERE status = 'Completed' AND belongsTo = :groupId")
                .param("groupId", groupId)
                .update();
    }

    // Expose both persisted `status` and derived `completed` so readers can trust the stored
    // status column without recomputing overdue dates while preserving boolean convenience.
    private ToDoItemDto mapItem(ResultSet rs, int rowNum) throws SQLException {
        Date dueDate = rs.getDate("dueDate");
        String status = rs.getString("status");
        return new ToDoItemDto(
                rs.getInt("id"),
                rs.getString("name"),
                dueDate != null ? dueDate.toString() : "",
                "Completed".equals(status),
                status,
                String.valueOf(rs.getInt("belongsTo")));
    }
}
