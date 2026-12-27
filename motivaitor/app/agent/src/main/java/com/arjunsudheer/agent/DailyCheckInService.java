package com.arjunsudheer.agent;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientException;

import com.arjunsudheer.agent.dto.CheckInPrompt;
import com.arjunsudheer.agent.dto.CheckInResponse;
import com.arjunsudheer.agent.dto.CoachReply;
import com.arjunsudheer.agent.dto.ToDoItemDto;
import com.embabel.agent.api.invocation.AgentInvocation;
import com.embabel.agent.core.AgentPlatform;

@Service
public class DailyCheckInService {

    private static final Logger log = LoggerFactory.getLogger(DailyCheckInService.class);

    private final ToDoApiClient apiClient;
    private final ObjectProvider<AgentPlatform> agentPlatformProvider;
    private final ChatHistoryStore chatHistoryStore;
    private final Clock clock;
    private final boolean aiEnabled;
    private final int checkInHour;

    private final AtomicReference<CheckInResponse> cachedCheckIn = new AtomicReference<>();
    private final Set<String> deliveredSessions = ConcurrentHashMap.newKeySet();

    public DailyCheckInService(
            ToDoApiClient apiClient,
            ObjectProvider<AgentPlatform> agentPlatformProvider,
            ChatHistoryStore chatHistoryStore,
            Clock clock,
            @Value("${app.ai.enabled:true}") boolean aiEnabled,
            @Value("${app.checkin.hour:17}") int checkInHour) {
        this.apiClient = apiClient;
        this.agentPlatformProvider = agentPlatformProvider;
        this.chatHistoryStore = chatHistoryStore;
        this.clock = clock;
        this.aiEnabled = aiEnabled;
        this.checkInHour = checkInHour;
    }

    @Scheduled(cron = "${app.checkin.cron:0 0 17 * * *}", zone = "${app.checkin.zone:America/Los_Angeles}")
    public void scheduledDailyCheckIn() {
        try {
            ensureGeneratedForDate(LocalDate.now(clock));
        } catch (RuntimeException ex) {
            log.warn("Scheduled daily check-in failed: {}", ex.getMessage());
        }
    }

    public CheckInResponse getDailyCheckIn(String sessionId) {
        LocalDate today = LocalDate.now(clock);
        LocalTime now = LocalTime.now(clock);
        if (now.getHour() < checkInHour) {
            return new CheckInResponse(false, today.toString(), null, 0, 0);
        }

        CheckInResponse checkIn = ensureGeneratedForDate(today);
        if (checkIn.available() && sessionId != null && !sessionId.isBlank()) {
            String deliveryKey = today + ":" + sessionId;
            if (deliveredSessions.add(deliveryKey)) {
                chatHistoryStore.appendAssistantMessage(sessionId, checkIn.response());
            }
        }
        return checkIn;
    }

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
            deliveredSessions.clear();
            return generated;
        }
    }

    private CheckInResponse buildCheckIn(LocalDate today) {
        List<ToDoItemDto> items;
        Map<Integer, String> groups;
        try {
            groups = apiClient.getToDoLists();
            items = apiClient.getAllToDoItems();
        } catch (RestClientException ex) {
            log.warn("Could not fetch tasks for daily check-in: {}", ex.getMessage());
            return new CheckInResponse(false, today.toString(), null, 0, 0);
        }

        List<String> incompleteTasks = new ArrayList<>();
        List<String> overdueTasks = new ArrayList<>();
        for (ToDoItemDto item : items) {
            if (item.completed()) {
                continue;
            }
            String label = formatTaskLabel(item, groups);
            if (ToDoTools.isOverdue(item.date(), today)) {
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

    private String generateMessage(LocalDate today, List<String> incompleteTasks, List<String> overdueTasks) {
        AgentPlatform agentPlatform = agentPlatformProvider.getIfAvailable();
        if (aiEnabled && agentPlatform != null) {
            try {
                AgentInvocation<CoachReply> invocation = AgentInvocation.create(agentPlatform, CoachReply.class);
                CoachReply reply = invocation.invoke(new CheckInPrompt(today.toString(), incompleteTasks, overdueTasks));
                if (reply != null && reply.message() != null && !reply.message().isBlank()) {
                    return reply.message().trim();
                }
            } catch (RuntimeException ex) {
                log.warn("LLM unavailable for daily check-in, using deterministic summary: {}", ex.getMessage());
            }
        }
        return buildFallbackMessage(incompleteTasks, overdueTasks);
    }

    static String buildFallbackMessage(List<String> incompleteTasks, List<String> overdueTasks) {
        StringBuilder builder = new StringBuilder("Here's your 5:00 PM check-in:\n");

        builder.append("\nIncomplete tasks:\n");
        if (incompleteTasks.isEmpty()) {
            builder.append("- None\n");
        } else {
            incompleteTasks.forEach(task -> builder.append("- ").append(task).append("\n"));
        }

        builder.append("\nOverdue tasks:\n");
        if (overdueTasks.isEmpty()) {
            builder.append("- None\n");
        } else {
            overdueTasks.forEach(task -> builder.append("- ").append(task).append("\n"));
            builder.append("\nWhat made ")
                    .append(overdueTasks.size() == 1 ? "this overdue task" : "these overdue tasks")
                    .append(" slip? I can help reschedule, break ")
                    .append(overdueTasks.size() == 1 ? "it" : "them")
                    .append(" into smaller steps, or restructure your list.");
        }
        return builder.toString().trim();
    }

    private static String formatTaskLabel(ToDoItemDto item, Map<Integer, String> groups) {
        String listName = ToDoTools.DEFAULT_GROUP_NAME;
        try {
            listName = groups.getOrDefault(Integer.parseInt(item.belongsTo()), ToDoTools.DEFAULT_GROUP_NAME);
        } catch (NumberFormatException ignored) {
            // Keep default list label
        }
        return item.name() + " (list: " + listName + ", due: " + item.date() + ")";
    }
}
