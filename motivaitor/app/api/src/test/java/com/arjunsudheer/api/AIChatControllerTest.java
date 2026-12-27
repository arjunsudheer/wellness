package com.arjunsudheer.api;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(AIChatController.class)
@TestPropertySource(properties = {
        "app.agent.enabled=false"
})
class AIChatControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Test
    void statusReportsDisabledWhenAgentIsDisabled() throws Exception {
        mockMvc.perform(get("/ai-chat/status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(false))
                .andExpect(jsonPath("$.reachable").value(false));
    }

    @Test
    void checkInReturnsUnavailableFlagWhenAgentIsDisabled() throws Exception {
        mockMvc.perform(get("/ai-chat/check-in").param("sessionId", "s1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.available").value(false));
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
    void chatReturns503WhenAgentIsDisabled() throws Exception {
        mockMvc.perform(post("/ai-chat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"prompt\":\"Plan my day\",\"sessionId\":\"s1\"}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("AI agent is disabled."));
    }
}
