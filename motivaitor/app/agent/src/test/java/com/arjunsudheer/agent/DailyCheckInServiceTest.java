package com.arjunsudheer.agent;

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
import org.springframework.beans.factory.ObjectProvider;

import com.arjunsudheer.agent.dto.CheckInResponse;
import com.arjunsudheer.agent.dto.ToDoItemDto;
import com.embabel.agent.core.AgentPlatform;

@ExtendWith(MockitoExtension.class)
class DailyCheckInServiceTest {

    @Mock
    private ToDoApiClient apiClient;

    @Mock
    private ObjectProvider<AgentPlatform> agentPlatformProvider;

    @Test
    void returnsUnavailableBeforeFivePm() {
        Clock afternoon = Clock.fixed(Instant.parse("2026-12-27T16:59:00Z"), ZoneOffset.UTC);
        DailyCheckInService service = new DailyCheckInService(
                apiClient, agentPlatformProvider, new ChatHistoryStore(), afternoon, false, 17);

        CheckInResponse response = service.getDailyCheckIn("s1");

        assertThat(response.available()).isFalse();
        assertThat(response.response()).isNull();
    }

    @Test
    void generatesAndCachesFallbackCheckInAfterFivePmWithRestructuringQuestion() {
        Clock evening = Clock.fixed(Instant.parse("2026-12-27T17:05:00Z"), ZoneOffset.UTC);
        ChatHistoryStore historyStore = new ChatHistoryStore();
        DailyCheckInService service = new DailyCheckInService(
                apiClient, agentPlatformProvider, historyStore, evening, false, 17);

        when(apiClient.getToDoLists()).thenReturn(Map.of(0, "My Tasks"));
        when(apiClient.getAllToDoItems()).thenReturn(List.of(
                new ToDoItemDto(1, "Submit taxes", "2026-12-20", false, "0"),
                new ToDoItemDto(2, "Buy groceries", "2026-12-28", false, "0"),
                new ToDoItemDto(3, "Already done", "2026-12-19", true, "0")));

        CheckInResponse first = service.getDailyCheckIn("session-a");
        CheckInResponse second = service.getDailyCheckIn("session-a");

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
        // Only fetched once per day
        verify(apiClient, times(1)).getAllToDoItems();
        // Appended to session history once so replies keep context
        assertThat(historyStore.getFormattedHistory("session-a")).contains("Submit taxes");
    }

    @Test
    void returnsAllClearMessageWhenNoPendingTasks() {
        Clock evening = Clock.fixed(Instant.parse("2026-12-27T18:00:00Z"), ZoneOffset.UTC);
        DailyCheckInService service = new DailyCheckInService(
                apiClient, agentPlatformProvider, new ChatHistoryStore(), evening, false, 17);

        when(apiClient.getToDoLists()).thenReturn(Map.of(0, "My Tasks"));
        when(apiClient.getAllToDoItems()).thenReturn(List.of(
                new ToDoItemDto(1, "Completed", "2026-12-27", true, "0")));

        CheckInResponse response = service.getDailyCheckIn("session-b");

        assertThat(response.available()).isTrue();
        assertThat(response.overdueCount()).isZero();
        assertThat(response.incompleteCount()).isZero();
        assertThat(response.response()).contains("no incomplete or overdue tasks");
    }
}
