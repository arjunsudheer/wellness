package com.arjunsudheer.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.beans.factory.ObjectProvider;

import com.arjunsudheer.agent.CoachInvocationService.PromptResult;
import com.embabel.agent.core.AgentPlatform;

@ExtendWith(MockitoExtension.class)
class CoachInvocationServiceTest {

    @Mock
    private ObjectProvider<AgentPlatform> agentPlatformProvider;

    private final Clock clock = Clock.fixed(Instant.parse("2026-12-27T18:00:00Z"), ZoneOffset.UTC);

    @Test
    void rejectsBlankPromptAsInvalidRequest() {
        var service = new CoachInvocationService(agentPlatformProvider, new ChatHistoryStore(), clock, true);

        var result = service.promptAgent("   ", "s1");

        assertThat(result).isEqualTo(new PromptResult.InvalidRequest("Prompt is required."));
    }

    @Test
    void returnsUnavailableWhenDisabledOrMissingPlatform() {
        when(agentPlatformProvider.getIfAvailable()).thenReturn(null);
        var service = new CoachInvocationService(agentPlatformProvider, new ChatHistoryStore(), clock, false);

        var result = service.promptAgent("Plan my day", "s1");

        assertThat(result).isEqualTo(new PromptResult.Unavailable("AI coach is currently disabled."));
    }
}
