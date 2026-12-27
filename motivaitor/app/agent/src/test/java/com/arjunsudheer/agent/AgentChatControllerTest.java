package com.arjunsudheer.agent;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Bean;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import com.arjunsudheer.agent.dto.CheckInResponse;
import com.embabel.agent.core.AgentPlatform;

@WebMvcTest(AgentChatController.class)
@TestPropertySource(properties = {
        "app.ai.enabled=false"
})
class AgentChatControllerTest {

    @TestConfiguration
    static class TestClockConfig {
        @Bean
        Clock clock() {
            return Clock.fixed(Instant.parse("2026-12-27T18:00:00Z"), ZoneOffset.UTC);
        }
    }

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private AgentPlatform agentPlatform;

    @MockitoBean
    private ChatHistoryStore chatHistoryStore;

    @MockitoBean
    private DailyCheckInService dailyCheckInService;

    @Test
    void statusReportsSandboxedAgentMetadata() throws Exception {
        mockMvc.perform(get("/ai-chat/status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sandboxed").value(true))
                .andExpect(jsonPath("$.model").value("gemma-4-e2b-it"))
                .andExpect(jsonPath("$.checkInHour").value(17));
    }

    @Test
    void checkInDelegatesToDailyCheckInService() throws Exception {
        when(dailyCheckInService.getDailyCheckIn("s1"))
                .thenReturn(new CheckInResponse(true, "2026-12-27", "Check-in message", 1, 2));

        mockMvc.perform(get("/ai-chat/check-in").param("sessionId", "s1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.available").value(true))
                .andExpect(jsonPath("$.overdueCount").value(1))
                .andExpect(jsonPath("$.incompleteCount").value(2));
    }

    @Test
    void chatRejectsBlankPrompt() throws Exception {
        mockMvc.perform(post("/ai-chat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prompt\":\"  \"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Prompt is required."));
    }

    @Test
    void chatReturns503WhenDisabled() throws Exception {
        mockMvc.perform(post("/ai-chat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prompt\":\"Help me plan\",\"sessionId\":\"s1\"}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("AI agent is currently disabled."));
    }
}
