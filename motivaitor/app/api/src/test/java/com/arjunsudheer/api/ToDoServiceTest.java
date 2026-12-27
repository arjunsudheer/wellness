package com.arjunsudheer.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.dao.DuplicateKeyException;

import com.arjunsudheer.api.dto.CreateToDoItemRequest;
import com.arjunsudheer.api.dto.CreateToDoListRequest;
import com.arjunsudheer.api.dto.ToDoItemDto;
import com.arjunsudheer.api.dto.ToDoListDto;
import com.arjunsudheer.api.dto.UpdateToDoItemRequest;
import com.arjunsudheer.api.dto.UpdateToDoListRequest;

@ExtendWith(MockitoExtension.class)
class ToDoServiceTest {

    @Mock
    private ToDoRepository repository;

    private ToDoService service;

    @BeforeEach
    void setUp() {
        Clock fixedClock = Clock.fixed(Instant.parse("2026-12-27T08:00:00Z"), ZoneOffset.UTC);
        service = new ToDoService(repository, fixedClock);
    }

    @Test
    void getToDoListsDelegatesToRepository() {
        when(repository.findAllGroups()).thenReturn(Map.of(0, "My Tasks", 1, "Work"));

        assertThat(service.getToDoLists()).containsOnly(Map.entry(0, "My Tasks"), Map.entry(1, "Work"));
    }

    @Test
    void getToDoItemsReturnsAllWhenGroupIdIsNullOrNegative() {
        List<ToDoItemDto> all = List.of(new ToDoItemDto(1, "Task", "2099-01-01", false, "Active", "0"));
        when(repository.findAllItems()).thenReturn(all);

        assertThat(service.getToDoItems(null)).isEqualTo(all);
        assertThat(service.getToDoItems(-1)).isEqualTo(all);
    }

    @Test
    void getToDoItemsFiltersByGroupId() {
        List<ToDoItemDto> items = List.of(new ToDoItemDto(2, "Work Task", "2099-01-01", false, "Active", "1"));
        when(repository.findItemsByGroup(1)).thenReturn(items);

        assertThat(service.getToDoItems(1)).isEqualTo(items);
    }

    @Test
    void createToDoListDefaultsBlankNameToUntitledList() {
        when(repository.createGroup("Untitled List")).thenReturn(new ToDoListDto(1, "Untitled List"));

        ToDoListDto created = service.createToDoList(new CreateToDoListRequest("   "));

        assertThat(created).isEqualTo(new ToDoListDto(1, "Untitled List"));
    }

    @Test
    void createToDoListThrowsConflictOnDuplicate() {
        when(repository.createGroup("Personal")).thenThrow(new DuplicateKeyException("dup"));

        assertThatThrownBy(() -> service.createToDoList(new CreateToDoListRequest("Personal")))
                .isInstanceOf(ConflictException.class)
                .hasMessageContaining("Personal");
    }

    @Test
    void renameToDoListProtectsDefaultGroup() {
        assertThatThrownBy(() -> service.renameToDoList(new UpdateToDoListRequest(0, "Renamed")))
                .isInstanceOf(BadRequestException.class);
    }

    @Test
    void renameToDoListThrowsNotFoundWhenMissing() {
        when(repository.renameGroup(99, "New Name")).thenReturn(0);

        assertThatThrownBy(() -> service.renameToDoList(new UpdateToDoListRequest(99, "New Name")))
                .isInstanceOf(NotFoundException.class);
    }

    @Test
    void renameToDoListReturnsUpdatedDto() {
        when(repository.renameGroup(2, "Fitness")).thenReturn(1);

        assertThat(service.renameToDoList(new UpdateToDoListRequest(2, " Fitness ")))
                .isEqualTo(new ToDoListDto(2, "Fitness"));
    }

    @Test
    void deleteToDoListProtectsDefaultGroup() {
        assertThatThrownBy(() -> service.deleteToDoList(0))
                .isInstanceOf(BadRequestException.class);
    }

    @Test
    void deleteToDoListThrowsNotFoundWhenMissing() {
        when(repository.deleteGroup(42)).thenReturn(0);

        assertThatThrownBy(() -> service.deleteToDoList(42))
                .isInstanceOf(NotFoundException.class);
    }

    @Test
    void createToDoItemValidatesInputs() {
        assertThatThrownBy(() -> service.createToDoItem(new CreateToDoItemRequest(" ", "2099-01-01", "Active", 0)))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> service.createToDoItem(new CreateToDoItemRequest("Task", "not-a-date", "Active", 0)))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> service.createToDoItem(new CreateToDoItemRequest("Task", "2099-01-01", "Active", null)))
                .isInstanceOf(BadRequestException.class);
    }

    @Test
    void createToDoItemRejectsUnknownGroup() {
        when(repository.groupExists(9)).thenReturn(false);

        assertThatThrownBy(() -> service.createToDoItem(new CreateToDoItemRequest("Task", "2099-01-01", "Active", 9)))
                .isInstanceOf(NotFoundException.class);
    }

    @Test
    void createToDoItemDefaultsBlankStatusToActiveAndRejectsInvalidStatus() {
        when(repository.groupExists(0)).thenReturn(true);
        ToDoItemDto expected = new ToDoItemDto(10, "Buy milk", "2099-05-01", false, "Active", "0");
        when(repository.createItem("Buy milk", LocalDate.of(2099, 5, 1), "Active", 0)).thenReturn(expected);

        assertThat(service.createToDoItem(new CreateToDoItemRequest("Buy milk", "2099-05-01", "  ", 0)))
                .isEqualTo(expected);

        assertThatThrownBy(() -> service.createToDoItem(new CreateToDoItemRequest("Buy milk", "2099-05-01", "Weird", 0)))
                .isInstanceOf(BadRequestException.class)
                .hasMessageContaining("Invalid status");
    }

    @Test
    void updateToDoItemValidatesStatusAndNotFound() {
        assertThatThrownBy(() -> service.updateToDoItem(new UpdateToDoItemRequest(1, "Task", "2099-01-01", "Invalid")))
                .isInstanceOf(BadRequestException.class);

        when(repository.updateItem(anyInt(), anyString(), org.mockito.ArgumentMatchers.any(), anyString()))
                .thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.updateToDoItem(new UpdateToDoItemRequest(77, "Task", "2099-01-01", "Completed")))
                .isInstanceOf(NotFoundException.class);
    }

    @Test
    void updateToDoItemReturnsUpdatedRecord() {
        ToDoItemDto updated = new ToDoItemDto(1, "Done task", "2099-01-01", true, "Completed", "0");
        when(repository.updateItem(1, "Done task", LocalDate.of(2099, 1, 1), "Completed"))
                .thenReturn(Optional.of(updated));

        assertThat(service.updateToDoItem(new UpdateToDoItemRequest(1, "Done task", "2099-01-01", "Completed")))
                .isEqualTo(updated);
    }

    @Test
    void markOverdueTasksUsesClockDate() {
        when(repository.markOverdueItems(LocalDate.of(2026, 12, 27))).thenReturn(2);

        assertThat(service.markOverdueTasks()).isEqualTo(2);
        verify(repository).markOverdueItems(LocalDate.of(2026, 12, 27));
    }

    @Test
    void deleteToDoItemThrowsNotFoundWhenMissing() {
        when(repository.deleteItem(5)).thenReturn(0);

        assertThatThrownBy(() -> service.deleteToDoItem(5))
                .isInstanceOf(NotFoundException.class);
    }

    @Test
    void deleteCompletedToDoItemsScopesToGroupAndValidatesExistence() {
        when(repository.deleteCompletedItems(null)).thenReturn(3);
        assertThat(service.deleteCompletedToDoItems(null)).isEqualTo(3);
        verify(repository).deleteCompletedItems(null);

        when(repository.groupExists(2)).thenReturn(true);
        when(repository.deleteCompletedItems(2)).thenReturn(1);
        assertThat(service.deleteCompletedToDoItems(2)).isEqualTo(1);

        when(repository.groupExists(99)).thenReturn(false);
        assertThatThrownBy(() -> service.deleteCompletedToDoItems(99))
                .isInstanceOf(NotFoundException.class);
    }
}
