package com.arjunsudheer.agent;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.stereotype.Component;

@Component
public class ChatHistoryStore {

    private static final int MAX_MESSAGES_PER_SESSION = 30;
    private final Map<String, List<String>> histories = new ConcurrentHashMap<>();

    public String getFormattedHistory(String sessionId) {
        List<String> messages = histories.getOrDefault(sessionId, List.of());
        if (messages.isEmpty()) {
            return "(No prior conversation yet.)";
        }
        return String.join("\n", messages);
    }

    public void appendUserMessage(String sessionId, String message) {
        append(sessionId, "User: " + message);
    }

    public void appendAssistantMessage(String sessionId, String message) {
        append(sessionId, "Assistant: " + message);
    }

    private void append(String sessionId, String entry) {
        histories.compute(sessionId, (key, existing) -> {
            List<String> list = existing == null ? new java.util.ArrayList<>() : new java.util.ArrayList<>(existing);
            list.add(entry);
            if (list.size() > MAX_MESSAGES_PER_SESSION) {
                return new java.util.ArrayList<>(list.subList(list.size() - MAX_MESSAGES_PER_SESSION, list.size()));
            }
            return list;
        });
    }
}
