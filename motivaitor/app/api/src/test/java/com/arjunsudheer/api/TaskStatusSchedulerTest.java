package com.arjunsudheer.api;

import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class TaskStatusSchedulerTest {

    @Mock
    private ToDoService toDoService;

    @InjectMocks
    private TaskStatusScheduler scheduler;

    @Test
    void refreshesOverdueStatusesOnStartupAndMidnight() {
        when(toDoService.markOverdueTasks()).thenReturn(1);

        scheduler.refreshOnStartup();
        scheduler.refreshAtMidnight();

        verify(toDoService, times(2)).markOverdueTasks();
    }

    @Test
    void swallowsExceptionsDuringRefresh() {
        when(toDoService.markOverdueTasks()).thenThrow(new RuntimeException("DB offline"));

        scheduler.refreshOnStartup();
        scheduler.refreshAtMidnight();

        verify(toDoService, times(2)).markOverdueTasks();
    }
}
