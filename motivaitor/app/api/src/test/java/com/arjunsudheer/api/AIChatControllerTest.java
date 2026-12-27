package com.arjunsudheer.api;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import com.arjunsudheer.api.dto.ChatResponse;
import com.arjunsudheer.api.dto.CheckInResponse;

@WebMvcTest(AIChatController.class)
class AIChatControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private AgentProxyClient agentProxyClient;

    @MockitoBean
    private DailyCheckInService dailyCheckInService;

    @Test
    void checkInDelegatesToDailyCheckInService() throws Exception {
        when(dailyCheckInService.getDailyCheckIn())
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
                        .content("{\"prompt\":\"   \"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Prompt is required."));
    }

    @Test
    void chatReturnsAgentResponse() throws Exception {
        when(agentProxyClient.promptAgent("Plan my day", "s1"))
                .thenReturn(new ChatResponse("Here is your plan.", true));

        mockMvc.perform(post("/ai-chat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prompt\":\"  Plan my day  \",\"sessionId\":\"s1\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.response").value("Here is your plan."))
                .andExpect(jsonPath("$.reload").value(true));
    }

    @Test
    void chatReturns503WhenAgentIsUnavailable() throws Exception {
        when(agentProxyClient.promptAgent("Plan my day", "s1"))
                .thenThrow(new ServiceUnavailableException("AI coach is disabled."));

        mockMvc.perform(post("/ai-chat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prompt\":\"Plan my day\",\"sessionId\":\"s1\"}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("AI coach is disabled."));
    }
}
