package com.arjunsudheer.api;

import java.time.Clock;
import java.time.ZoneId;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.scheduling.annotation.EnableScheduling;

/**
 * Spring Boot entry point for the motivAItor core API service.
 */
@SpringBootApplication
@EnableScheduling
public class BackendApplication {

    /** Creates the Spring Boot application instance. */
    public BackendApplication() {}

    /**
     * Launches the core API application.
     *
     * @param args command-line arguments passed to Spring Boot
     */
    public static void main(String[] args) {
        SpringApplication.run(BackendApplication.class, args);
    }

    /**
     * Provides the timezone-aware clock used for midnight overdue refreshes and daily check-ins.
     *
     * @param zoneId IANA timezone identifier configured via {@code app.checkin.zone}
     * @return system clock pinned to the configured zone
     */
    @Bean
    public Clock appClock(@Value("${app.checkin.zone:America/Los_Angeles}") String zoneId) {
        return Clock.system(ZoneId.of(zoneId));
    }
}
