package com.arjunsudheer.agent;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class ChatHistoryStoreTest {

    @Test
    void evictsLeastRecentlyUsedSessionsBeyondCap() {
        ChatHistoryStore store = new ChatHistoryStore(2, 10);
        store.appendTurn("s1", "hello 1", "hi 1");
        store.appendTurn("s2", "hello 2", "hi 2");
        // Access s1 so s2 becomes least recently used
        assertThat(store.getFormattedHistory("s1")).contains("hello 1");

        store.appendTurn("s3", "hello 3", "hi 3");

        assertThat(store.sessionCount()).isEqualTo(2);
        assertThat(store.getFormattedHistory("s1")).contains("hello 1");
        assertThat(store.getFormattedHistory("s2")).isEqualTo("(No prior conversation yet.)");
        assertThat(store.getFormattedHistory("s3")).contains("hello 3");
    }

    @Test
    void trimsMessagesPerSession() {
        ChatHistoryStore store = new ChatHistoryStore(5, 2);
        store.appendTurn("s1", "first", "reply1");
        store.appendTurn("s1", "second", "reply2");

        String history = store.getFormattedHistory("s1");
        assertThat(history).doesNotContain("first").contains("second").contains("reply2");
    }
}
