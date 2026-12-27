package com.arjunsudheer.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import com.arjunsudheer.api.dto.ChatResponse;
import com.arjunsudheer.api.dto.CheckInResponse;
import com.arjunsudheer.api.dto.ToDoItemDto;

@ExtendWith(MockitoExtension.class)
class DailyCheckInServiceTest {

    @Mock
    private ToDoService toDoService;

    @Mock
    private AgentProxyClient agentProxyClient;

    @Test
    void returnsUnavailableBeforeCheckInHour() {
        Clock afternoon = Clock.fixed(Instant.parse("2026-12-27T16:59:00Z"), ZoneOffset.UTC);
        DailyCheckInService service = new DailyCheckInService(toDoService, agentProxyClient, afternoon, 17);

        CheckInResponse response = service.getDailyCheckIn();

        assertThat(response.available()).isFalse();
        assertThat(response.response()).isNull();
    }

    @Test
    void generatesAndCachesFallbackCheckInAfterFivePmWhenAgentDisabled() {
        Clock evening = Clock.fixed(Instant.parse("2026-12-27T17:05:00Z"), ZoneOffset.UTC);
        DailyCheckInService service = new DailyCheckInService(toDoService, agentProxyClient, evening, 17);

        when(agentProxyClient.isEnabled()).thenReturn(false);
        when(toDoService.getToDoLists()).thenReturn(Map.of(0, "My Tasks"));
        when(toDoService.getToDoItems(null)).thenReturn(List.of(
                new ToDoItemDto(1, "Submit taxes", "2026-12-20", false, "Overdue", "0"),
                new ToDoItemDto(2, "Buy groceries", "2026-12-28", false, "Active", "0"),
                new ToDoItemDto(3, "Already done", "2026-12-19", true, "Completed", "0")));

        CheckInResponse first = service.getDailyCheckIn();
        CheckInResponse second = service.getDailyCheckIn();

        assertThat(first.available()).isTrue();
        assertThat(first.overdueCount()).isEqualTo(1);
        assertThat(first.incompleteCount()).isEqualTo(1);
        assertThat(first.response())
                .contains("Submit taxes")
                .contains("Buy groceries")
                .doesNotContain("Already done")
                .containsIgnoringCase("overdue")
                .containsIgnoringCase("restructure");

        assertThat(second).isEqualTo(first);
        verify(toDoService, times(1)).getToDoItems(null);
    }

    @Test
    void delegatesCheckInPromptToAgentUnderDedicatedSession() {
        Clock evening = Clock.fixed(Instant.parse("2026-12-27T17:15:00Z"), ZoneOffset.UTC);
        DailyCheckInService service = new DailyCheckInService(toDoService, agentProxyClient, evening, 17);

        when(agentProxyClient.isEnabled()).thenReturn(true);
        when(toDoService.getToDoLists()).thenReturn(Map.of(0, "My Tasks"));
        when(toDoService.getToDoItems(null)).thenReturn(List.of(
                new ToDoItemDto(1, "Submit taxes", "2026-12-20", false, "Overdue", "0")));
        when(agentProxyClient.promptAgent(
                org.mockito.ArgumentMatchers.contains("Submit taxes"),
                org.mockito.ArgumentMatchers.eq(DailyCheckInService.CHECKIN_SESSION_ID)))
                .thenReturn(new ChatResponse("Let's tackle Submit taxes together!", true));

        CheckInResponse response = service.getDailyCheckIn();

        assertThat(response.available()).isTrue();
        assertThat(response.response()).isEqualTo("Let's tackle Submit taxes together!");
    }

    @Test
    void returnsAllClearMessageWhenNoPendingTasks() {
        Clock evening = Clock.fixed(Instant.parse("2026-12-27T18:00:00Z"), ZoneOffset.UTC);
        DailyCheckInService service = new DailyCheckInService(toDoService, agentProxyClient, evening, 17);

        when(toDoService.getToDoLists()).thenReturn(Map.of(0, "My Tasks"));
        when(toDoService.getToDoItems(null)).thenReturn(List.of(
                new ToDoItemDto(1, "Completed", "2026-12-27", true, "Completed", "0")));

        CheckInResponse response = service.getDailyCheckIn();

        assertThat(response.available()).isTrue();
        assertThat(response.overdueCount()).isZero();
        assertThat(response.incompleteCount()).isZero();
        assertThat(response.response()).contains("no incomplete or overdue tasks");
    }
}
