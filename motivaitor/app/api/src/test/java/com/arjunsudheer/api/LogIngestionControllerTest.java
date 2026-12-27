package com.arjunsudheer.api;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(LogIngestionController.class)
class LogIngestionControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Test
    void acceptsValidFrontendAndAgentEntries() throws Exception {
        String payload = """
                {
                  "entries": [
                    {
                      "source": "frontend",
                      "level": "INFO",
                      "logger": "web.app",
                      "event": "task.created",
                      "message": "Created task\\nwith newline",
                      "sessionId": "sess-1",
                      "traceId": "tr-1"
                    },
                    {
                      "source": "agent",
                      "level": "WARN",
                      "logger": "agent.trace",
                      "event": "tool.call.error",
                      "message": "Timeout calling API",
                      "sessionId": "sess-1",
                      "traceId": "tr-1"
                    },
                    {
                      "source": "frontend",
                      "level": "ERROR",
                      "logger": "web.global",
                      "message": "   "
                    }
                  ]
                }
                """;

        mockMvc.perform(post("/logs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.accepted").value(2));
    }

    @Test
    void handlesEmptyOrMissingBody() throws Exception {
        mockMvc.perform(post("/logs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.accepted").value(0));

        mockMvc.perform(post("/logs"))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.accepted").value(0));
    }

    @Test
    void sanitizesUnknownSourcesAndCapsBatchSize() throws Exception {
        StringBuilder entries = new StringBuilder();
        for (int i = 0; i < 60; i++) {
            if (i > 0) entries.append(',');
            entries.append("{\"source\":\"evil\",\"level\":\"DEBUG\",\"logger\":\"bad/logger\",\"message\":\"msg ")
                    .append(i)
                    .append("\"}");
        }
        mockMvc.perform(post("/logs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"entries\":[" + entries + "]}"))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.accepted").value(LogIngestionController.MAX_BATCH_SIZE));
    }
}
