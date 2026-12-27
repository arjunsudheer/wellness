package com.arjunsudheer.agent;

import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import com.arjunsudheer.agent.CoachInvocationService.PromptResult;

@WebMvcTest(AgentChatController.class)
class AgentChatControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private CoachInvocationService coachInvocationService;

    @Test
    void promptAgentReturnsOkResponseOnSuccess() throws Exception {
        when(coachInvocationService.promptAgent("Help me plan", "s1", "trace-123"))
                .thenReturn(new PromptResult.Ok("Start with one small step."));

        mockMvc.perform(post("/promptAgent")
                        .header("X-Trace-Id", "trace-123")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prompt\":\"Help me plan\",\"sessionId\":\"s1\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.response").value("Start with one small step."))
                .andExpect(jsonPath("$.reload").value(true));
    }

    @Test
    void promptAgentReturns400OnInvalidRequest() throws Exception {
        when(coachInvocationService.promptAgent(eq("  "), eq(null), anyString()))
                .thenReturn(new PromptResult.InvalidRequest("Prompt is required."));

        mockMvc.perform(post("/promptAgent")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prompt\":\"  \"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Prompt is required."));
    }

    @Test
    void promptAgentReturns503WithCleanedErrorWhenUnavailable() throws Exception {
        when(coachInvocationService.promptAgent(eq("Help me plan"), eq("s1"), anyString()))
                .thenReturn(new PromptResult.Unavailable("AI coach is currently disabled."));

        mockMvc.perform(post("/promptAgent")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prompt\":\"Help me plan\",\"sessionId\":\"s1\"}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("AI coach is currently disabled."));
    }
}
