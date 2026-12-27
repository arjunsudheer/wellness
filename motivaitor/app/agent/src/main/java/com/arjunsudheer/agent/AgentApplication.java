package com.arjunsudheer.agent;

import java.time.Clock;
import java.time.ZoneId;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;

/**
 * Spring Boot entry point for the sandboxed motivAItor AI agent service.
 */
@SpringBootApplication
public class AgentApplication {

    /** Creates the Spring Boot application instance. */
    public AgentApplication() {}

    /**
     * Launches the agent application.
     *
     * @param args command-line arguments passed to Spring Boot
     */
    public static void main(String[] args) {
        SpringApplication.run(AgentApplication.class, args);
    }

    /**
     * Provides the timezone-aware clock used for prompt dates and default due dates.
     *
     * @param zoneId IANA timezone identifier configured via {@code app.timezone}
     * @return system clock pinned to the configured zone
     */
    @Bean
    public Clock appClock(@Value("${app.timezone:America/Los_Angeles}") String zoneId) {
        return Clock.system(ZoneId.of(zoneId));
    }
}
