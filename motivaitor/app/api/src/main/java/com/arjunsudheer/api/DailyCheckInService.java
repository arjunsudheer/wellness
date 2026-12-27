package com.arjunsudheer.api;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import com.arjunsudheer.api.dto.ChatResponse;
import com.arjunsudheer.api.dto.CheckInResponse;
import com.arjunsudheer.api.dto.ToDoItemDto;

/**
 * Generates and caches the daily check-in summary inside the core API.
 *
 * <p>Check-in prompts are sent to the sandboxed agent under a dedicated {@code "daily-checkin"}
 * session ID so internal prompt text does not pollute individual user chat histories while still
 * allowing the agent to use its read tools for follow-up queries.
 */
@Service
public class DailyCheckInService {

    private static final Logger log = LoggerFactory.getLogger(DailyCheckInService.class);
    private static final String DEFAULT_GROUP_NAME = "My Tasks";
    static final String CHECKIN_SESSION_ID = "daily-checkin";

    private final ToDoService toDoService;
    private final AgentProxyClient agentProxyClient;
    private final Clock clock;
    private final int checkInHour;

    private final AtomicReference<CheckInResponse> cachedCheckIn = new AtomicReference<>();

    /**
     * Creates the daily check-in service.
     *
     * @param toDoService      service providing persisted lists and task statuses
     * @param agentProxyClient proxy client used to generate natural-language summaries
     * @param clock            timezone-aware clock for date/hour checks
     * @param checkInHour      hour of day (0-23) after which the check-in becomes available
     */
    public DailyCheckInService(
            ToDoService toDoService,
            AgentProxyClient agentProxyClient,
            Clock clock,
            @Value("${app.checkin.hour:17}") int checkInHour) {
        this.toDoService = toDoService;
        this.agentProxyClient = agentProxyClient;
        this.clock = clock;
        this.checkInHour = checkInHour;
    }

    /**
     * Scheduled trigger that pre-generates the daily check-in summary at the configured cron time.
     */
    @Scheduled(cron = "${app.checkin.cron:0 0 17 * * *}", zone = "${app.checkin.zone:America/Los_Angeles}")
    public void scheduledDailyCheckIn() {
        try {
            ensureGeneratedForDate(LocalDate.now(clock));
        } catch (RuntimeException ex) {
            log.warn("Scheduled daily check-in failed: {}", ex.getMessage());
        }
    }

    /**
     * Returns today's cached check-in summary once {@code checkInHour} has been reached,
     * generating it lazily if the scheduled run has not yet executed.
     *
     * @return check-in availability and summary payload
     */
    public CheckInResponse getDailyCheckIn() {
        LocalDate today = LocalDate.now(clock);
        LocalTime now = LocalTime.now(clock);
        if (now.getHour() < checkInHour) {
            return new CheckInResponse(false, today.toString(), null, 0, 0);
        }
        return ensureGeneratedForDate(today);
    }

    // Double-checked locking avoids duplicate LLM calls when the cron trigger and browser
    // polling hit a cold cache simultaneously.
    private CheckInResponse ensureGeneratedForDate(LocalDate today) {
        CheckInResponse current = cachedCheckIn.get();
        if (current != null && today.toString().equals(current.date())) {
            return current;
        }

        synchronized (this) {
            current = cachedCheckIn.get();
            if (current != null && today.toString().equals(current.date())) {
                return current;
            }
            CheckInResponse generated = buildCheckIn(today);
            cachedCheckIn.set(generated);
            return generated;
        }
    }

    // Relies on the persisted `status` column refreshed at midnight and startup by
    // TaskStatusScheduler rather than recomputing overdue dates here.
    private CheckInResponse buildCheckIn(LocalDate today) {
        Map<Integer, String> groups = toDoService.getToDoLists();
        List<ToDoItemDto> items = toDoService.getToDoItems(null);

        List<String> incompleteTasks = new ArrayList<>();
        List<String> overdueTasks = new ArrayList<>();
        for (ToDoItemDto item : items) {
            if (item.completed()) {
                continue;
            }
            String label = formatTaskLabel(item, groups);
            if ("Overdue".equals(item.status())) {
                overdueTasks.add(label);
            } else {
                incompleteTasks.add(label);
            }
        }

        if (incompleteTasks.isEmpty() && overdueTasks.isEmpty()) {
            String allDone = "5:00 PM check-in: You have no incomplete or overdue tasks today. Nice work!";
            return new CheckInResponse(true, today.toString(), allDone, 0, 0);
        }

        String message = generateMessage(today, incompleteTasks, overdueTasks);
        return new CheckInResponse(true, today.toString(), message, overdueTasks.size(), incompleteTasks.size());
    }

    // Falls back to a deterministic plain-text summary when the agent or LLM is unavailable
    // so the user still receives an actionable end-of-day overview.
    private String generateMessage(
            LocalDate today,
            List<String> incompleteTasks,
            List<String> overdueTasks) {
        if (agentProxyClient.isEnabled()) {
            String prompt = buildCheckInPrompt(today, incompleteTasks, overdueTasks);
            try {
                ChatResponse reply = agentProxyClient.promptAgent(prompt, CHECKIN_SESSION_ID);
                if (reply.response() != null && !reply.response().isBlank()) {
                    return reply.response().trim();
                }
            } catch (RuntimeException ex) {
                log.warn("AI agent unavailable for daily check-in, using deterministic summary: {}", ex.getMessage());
            }
        }
        return buildFallbackMessage(incompleteTasks, overdueTasks);
    }

    private static String buildCheckInPrompt(
            LocalDate today,
            List<String> incompleteTasks,
            List<String> overdueTasks) {
        return """
                This is the scheduled daily 5:00 PM check-in on %s.
                Write a concise, supportive plain-text message that:
                1. Lists the incomplete (upcoming/active) tasks.
                2. Lists any overdue tasks.
                3. For each overdue task, explicitly asks why it is overdue and offers to help restructure, reschedule, or break it into smaller steps.
                You may use read-only tools to inspect lists/tasks if needed, but do not modify any tasks yet; wait for the user's reply.

                Incomplete tasks:
                %s

                Overdue tasks:
                %s
                """.formatted(today, formatBulletList(incompleteTasks), formatBulletList(overdueTasks));
    }

    static String buildFallbackMessage(List<String> incompleteTasks, List<String> overdueTasks) {
        StringBuilder builder = new StringBuilder("Here's your 5:00 PM check-in:\n")
                .append("\nIncomplete tasks:\n")
                .append(formatBulletList(incompleteTasks))
                .append("\n\nOverdue tasks:\n")
                .append(formatBulletList(overdueTasks));

        if (!overdueTasks.isEmpty()) {
            String pronoun = overdueTasks.size() == 1 ? "it" : "them";
            String noun = overdueTasks.size() == 1 ? "this overdue task" : "these overdue tasks";
            builder.append("\n\nWhat made ")
                    .append(noun)
                    .append(" slip? I can help reschedule, break ")
                    .append(pronoun)
                    .append(" into smaller steps, or restructure your list.");
        }
        return builder.toString().trim();
    }

    private static String formatBulletList(List<String> tasks) {
        if (tasks.isEmpty()) {
            return "- None";
        }
        return String.join("\n", tasks.stream().map(task -> "- " + task).toList());
    }

    // Default gracefully when belongsTo cannot be parsed or references a removed list.
    private static String formatTaskLabel(ToDoItemDto item, Map<Integer, String> groups) {
        String listName = DEFAULT_GROUP_NAME;
        try {
            listName = groups.getOrDefault(Integer.parseInt(item.belongsTo()), DEFAULT_GROUP_NAME);
        } catch (NumberFormatException ignored) {
            // Keep default list label
        }
        return item.name() + " (list: " + listName + ", due: " + item.date() + ")";
    }
}
