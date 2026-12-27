package com.arjunsudheer.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import com.arjunsudheer.agent.dto.ToDoItemDto;
import com.arjunsudheer.agent.dto.ToDoListDto;

@ExtendWith(MockitoExtension.class)
class ToDoToolsTest {

    @Mock
    private ToDoApiClient apiClient;

    private ToDoTools tools;

    @BeforeEach
    void setUp() {
        Clock fixedClock = Clock.fixed(Instant.parse("2026-12-27T18:00:00Z"), ZoneOffset.UTC);
        tools = new ToDoTools(apiClient, fixedClock);
    }

    @Test
    void listToDoGroupsFormatsIdsAndNames() {
        when(apiClient.getToDoLists()).thenReturn(Map.of(0, "My Tasks"));

        assertThat(tools.listToDoGroups()).contains("0: My Tasks");
    }

    @Test
    void addToDoGroupDefaultsBlankName() {
        when(apiClient.addToDoList("Untitled List")).thenReturn(new ToDoListDto(1, "Untitled List"));

        assertThat(tools.addToDoGroup("  ")).contains("Untitled List").contains("id=1");
    }

    @Test
    void renameToDoGroupProtectsDefaultAndRenamesCustom() {
        when(apiClient.getToDoLists()).thenReturn(Map.of(0, "My Tasks", 2, "Work"));
        when(apiClient.renameToDoList(2, "Projects")).thenReturn(new ToDoListDto(2, "Projects"));

        assertThat(tools.renameToDoGroup("My Tasks", "Other")).contains("Cannot rename");
        verify(apiClient, never()).renameToDoList(0, "Other");

        assertThat(tools.renameToDoGroup("Work", "Projects")).contains("Renamed list 'Work' to 'Projects'");
    }

    @Test
    void deleteToDoGroupProtectsDefaultAndDeletesCustom() {
        when(apiClient.getToDoLists()).thenReturn(Map.of(0, "My Tasks", 3, "Temp"));

        assertThat(tools.deleteToDoGroup("My Tasks")).contains("Cannot delete");
        verify(apiClient, never()).deleteToDoList(0);

        assertThat(tools.deleteToDoGroup("Temp")).contains("Deleted list 'Temp'");
        verify(apiClient).deleteToDoList(3);
    }

    @Test
    void listToDoItemsHandlesAllAndFiltered() {
        when(apiClient.getToDoLists()).thenReturn(Map.of(0, "My Tasks", 1, "Work"));
        when(apiClient.getAllToDoItems()).thenReturn(List.of(
                new ToDoItemDto(10, "Old task", "2026-12-20", false, "0"),
                new ToDoItemDto(11, "Future task", "2026-12-30", false, "1")));

        String all = tools.listToDoItems("");
        assertThat(all).contains("[id=10] Old task").contains("Overdue");
        assertThat(all).contains("[id=11] Future task").contains("Active");

        when(apiClient.getToDoItemsByGroup(1)).thenReturn(List.of(
                new ToDoItemDto(11, "Future task", "2026-12-30", false, "1")));
        assertThat(tools.listToDoItems("Work")).contains("Future task").doesNotContain("Old task");
    }

    @Test
    void addToDoItemDefaultsDueDateAndGroupAndValidatesDate() {
        when(apiClient.getToDoLists()).thenReturn(Map.of(0, "My Tasks"));
        when(apiClient.addToDoItem("Meditate", "2026-12-27", "Active", 0))
                .thenReturn(new ToDoItemDto(5, "Meditate", "2026-12-27", false, "0"));

        assertThat(tools.addToDoItem("Meditate", "", "")).contains("id=5").contains("2026-12-27");
        assertThat(tools.addToDoItem("Bad date", "tomorrow", "")).contains("YYYY-MM-DD");
    }

    @Test
    void updateToDoItemSupportsPartialUpdates() {
        when(apiClient.getAllToDoItems()).thenReturn(List.of(
                new ToDoItemDto(7, "Draft plan", "2026-12-20", false, "0")));
        when(apiClient.updateToDoItem(7, "Draft plan", "2026-12-30", "Active"))
                .thenReturn(new ToDoItemDto(7, "Draft plan", "2026-12-30", false, "0"));

        assertThat(tools.updateToDoItem(7, "", "2026-12-30", ""))
                .contains("Updated task id=7")
                .contains("2026-12-30")
                .contains("status=Active");
    }

    @Test
    void setToDoItemCompletionMarksTaskCompleted() {
        when(apiClient.getAllToDoItems()).thenReturn(List.of(
                new ToDoItemDto(8, "Pay bill", "2026-12-28", false, "0")));
        when(apiClient.updateToDoItem(8, "Pay bill", "2026-12-28", "Completed"))
                .thenReturn(new ToDoItemDto(8, "Pay bill", "2026-12-28", true, "0"));

        assertThat(tools.setToDoItemCompletion(8, true)).contains("status=Completed");
    }

    @Test
    void deleteToDoItemAndDeleteCompletedCallApiClient() {
        when(apiClient.deleteCompletedToDoItems()).thenReturn(4);

        assertThat(tools.deleteToDoItem(9)).contains("Deleted task id=9");
        verify(apiClient).deleteToDoItem(9);

        assertThat(tools.deleteCompletedToDoItems()).contains("Deleted 4 completed");
    }
}
