package com.arjunsudheer.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;

import javax.sql.DataSource;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import com.arjunsudheer.api.dto.ToDoItemDto;
import com.arjunsudheer.api.dto.ToDoListDto;

@Tag("integration")
@Testcontainers
class ToDoRepositoryIntegrationTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:17-alpine")
            .withDatabaseName("motivaitor")
            .withUsername("postgres")
            .withPassword("postgres");

    private ToDoRepository repository;
    private JdbcClient jdbcClient;

    @BeforeEach
    void setUp() throws Exception {
        DataSource dataSource = new DriverManagerDataSource(
                postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        jdbcClient = JdbcClient.create(dataSource);
        jdbcClient.sql("DROP TABLE IF EXISTS ToDoLists, ToDoGroups").update();
        String sql = Files.readString(Path.of("src/initialize_db.sql"), StandardCharsets.UTF_8);
        jdbcClient.sql(sql).update();
        repository = new ToDoRepository(jdbcClient);
    }

    @Test
    void seedsDefaultMyTasksListAndStartsSequenceAtOne() {
        assertThat(repository.findAllGroups()).containsEntry(0, "My Tasks");

        ToDoListDto created = repository.createGroup("Work");
        assertThat(created.id()).isEqualTo(1);
        assertThat(created.name()).isEqualTo("Work");
    }

    @Test
    void enforcesUniqueGroupNamesAndCascadesDeletes() {
        ToDoListDto work = repository.createGroup("Work");
        assertThatThrownBy(() -> repository.createGroup("Work"))
                .isInstanceOf(DuplicateKeyException.class);

        ToDoItemDto item = repository.createItem("Ship PR", LocalDate.of(2099, 1, 1), "Active", work.id());
        assertThat(repository.findAllItems()).extracting(ToDoItemDto::id).contains(item.id());

        repository.deleteGroup(work.id());
        assertThat(repository.findAllItems()).extracting(ToDoItemDto::id).doesNotContain(item.id());
    }

    @Test
    void marksPastDueActiveItemsAsOverdue() {
        ToDoListDto work = repository.createGroup("Work");
        ToDoItemDto pastActive = repository.createItem("Late task", LocalDate.of(2026, 12, 20), "Active", work.id());
        ToDoItemDto dueToday = repository.createItem("Today task", LocalDate.of(2026, 12, 27), "Active", work.id());
        ToDoItemDto pastCompleted = repository.createItem("Done task", LocalDate.of(2026, 12, 10), "Completed", work.id());

        int updated = repository.markOverdueItems(LocalDate.of(2026, 12, 27));
        assertThat(updated).isEqualTo(1);

        var items = repository.findAllItems();
        assertThat(items).filteredOn(i -> i.id() == pastActive.id()).extracting(ToDoItemDto::status).containsExactly("Overdue");
        assertThat(items).filteredOn(i -> i.id() == dueToday.id()).extracting(ToDoItemDto::status).containsExactly("Active");
        assertThat(items).filteredOn(i -> i.id() == pastCompleted.id()).extracting(ToDoItemDto::status).containsExactly("Completed");
    }
}
