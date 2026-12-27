package com.arjunsudheer.agent;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * In-memory conversation history store bounded by both session count (LRU eviction)
 * and messages per session to prevent unbounded memory growth.
 */
@Component
public class ChatHistoryStore {

    static final int MAX_SESSIONS = 100;
    static final int MAX_MESSAGES_PER_SESSION = 30;

    private final int maxMessagesPerSession;
    private final Map<String, List<String>> histories;

    /**
     * Creates a history store with the default session and per-session message caps.
     */
    public ChatHistoryStore() {
        this(MAX_SESSIONS, MAX_MESSAGES_PER_SESSION);
    }

    // Access-ordered LinkedHashMap gives O(1) LRU eviction without adding an external cache dependency.
    ChatHistoryStore(int maxSessions, int maxMessagesPerSession) {
        this.maxMessagesPerSession = maxMessagesPerSession;
        this.histories = new LinkedHashMap<>(16, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, List<String>> eldest) {
                return size() > maxSessions;
            }
        };
    }

    /**
     * Returns the conversation history formatted for inclusion in an LLM prompt.
     *
     * @param sessionId conversation session identifier
     * @return newline-joined transcript, or a placeholder when no prior turns exist
     */
    public synchronized String getFormattedHistory(String sessionId) {
        List<String> messages = histories.get(sessionId);
        if (messages == null || messages.isEmpty()) {
            return "(No prior conversation yet.)";
        }
        return String.join("\n", messages);
    }

    /**
     * Appends a completed user/assistant turn to a session and trims older entries if needed.
     *
     * @param sessionId        conversation session identifier
     * @param userMessage      user prompt text
     * @param assistantMessage assistant reply text
     */
    public synchronized void appendTurn(String sessionId, String userMessage, String assistantMessage) {
        List<String> list = histories.computeIfAbsent(sessionId, key -> new ArrayList<>());
        list.add("User: " + userMessage);
        list.add("Assistant: " + assistantMessage);
        trimToLimit(list);
    }

    synchronized int sessionCount() {
        return histories.size();
    }

    // Drop the oldest entries in place so the backing list stays bounded per session.
    private void trimToLimit(List<String> list) {
        if (list.size() > maxMessagesPerSession) {
            list.subList(0, list.size() - maxMessagesPerSession).clear();
        }
    }
}
