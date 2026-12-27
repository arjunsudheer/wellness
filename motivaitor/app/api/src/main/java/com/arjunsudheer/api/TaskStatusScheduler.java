package com.arjunsudheer.api;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Refreshes persisted task statuses to {@code Overdue} at midnight and once on startup.
 *
 * <p>Running this inside the Spring container rather than via a host {@code systemd} timer
 * keeps overdue transitions portable across Docker, macOS, Linux, and WSL2 while ensuring
 * reads can trust the persisted {@code status} column without recomputing overdue dates.
 */
@Component
public class TaskStatusScheduler {

    private static final Logger log = LoggerFactory.getLogger(TaskStatusScheduler.class);

    private final ToDoService toDoService;

    /**
     * Creates the scheduler backed by {@link ToDoService}.
     *
     * @param toDoService service performing transactional overdue-status updates
     */
    public TaskStatusScheduler(ToDoService toDoService) {
        this.toDoService = toDoService;
    }

    /**
     * Marks any past-due {@code Active} tasks as {@code Overdue} on startup to catch up
     * if the service was offline across midnight.
     */
    @EventListener(ApplicationReadyEvent.class)
    public void refreshOnStartup() {
        runRefresh("startup");
    }

    /**
     * Marks any past-due {@code Active} tasks as {@code Overdue} at midnight in the
     * configured application timezone.
     */
    @Scheduled(
            cron = "${app.status-refresh.cron:0 0 0 * * *}",
            zone = "${app.checkin.zone:America/Los_Angeles}")
    public void refreshAtMidnight() {
        runRefresh("midnight");
    }

    // Swallow runtime failures so a transient DB issue at boot/midnight does not crash
    // scheduling threads or prevent the application from accepting HTTP traffic.
    private void runRefresh(String trigger) {
        try {
            int updated = toDoService.markOverdueTasks();
            if (updated > 0) {
                log.info("Marked {} task(s) as Overdue during {} refresh.", updated, trigger);
            }
        } catch (RuntimeException ex) {
            log.warn("Failed to refresh overdue task statuses during {}: {}", trigger, ex.getMessage());
        }
    }
}
