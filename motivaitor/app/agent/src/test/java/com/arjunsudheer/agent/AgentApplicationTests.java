package com.arjunsudheer.agent;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.TestPropertySource;

@SpringBootTest
@TestPropertySource(properties = {
        "app.ai.enabled=false",
        "app.logging.enabled=false",
        "embabel.agent.platform.models.openai.custom.api-key=test-key",
        "embabel.agent.platform.models.openai.custom.base-url=http://localhost:8081",
        "embabel.agent.platform.models.openai.custom.models=gemma-4-e2b-it"
})
class AgentApplicationTests {

    @Test
    void contextLoads() {
    }
}
