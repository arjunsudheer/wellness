package com.arjunsudheer.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import java.util.List;

import org.junit.jupiter.api.Test;

import com.arjunsudheer.agent.dto.CheckInPrompt;
import com.arjunsudheer.agent.dto.CoachPrompt;
import com.arjunsudheer.agent.dto.CoachReply;
import com.embabel.agent.test.unit.FakeOperationContext;
import com.embabel.agent.test.unit.FakePromptRunner;

class MotivaitorCoachAgentTest {

    @Test
    void respondToUserGeneratesPlainTextReplyWithHistoryAndDate() {
        var context = FakeOperationContext.create();
        var promptRunner = (FakePromptRunner) context.promptRunner();
        context.expectResponse("Added your task!");

        var agent = new MotivaitorCoachAgent(mock(ToDoTools.class));
        CoachReply reply = agent.respondToUser(
                new CoachPrompt("2026-12-27", "User: Hi", "Add a task to buy milk"),
                context);

        assertThat(reply.message()).isEqualTo("Added your task!");
        String prompt = promptRunner.getLlmInvocations().getFirst().getPrompt();
        assertThat(prompt)
                .contains("2026-12-27")
                .contains("User: Hi")
                .contains("Add a task to buy milk")
                .contains("plain text");
    }

    @Test
    void generateDailyCheckInGeneratesPlainTextWithIncompleteOverdueAndRestructuringInstructions() {
        var context = FakeOperationContext.create();
        var promptRunner = (FakePromptRunner) context.promptRunner();
        context.expectResponse("Let's review your tasks!");

        var agent = new MotivaitorCoachAgent(mock(ToDoTools.class));
        CoachReply reply = agent.generateDailyCheckIn(
                new CheckInPrompt(
                        "2026-12-27",
                        List.of("Buy groceries (due: 2026-12-28)"),
                        List.of("File taxes (due: 2026-12-20)")),
                context);

        assertThat(reply.message()).isEqualTo("Let's review your tasks!");
        String prompt = promptRunner.getLlmInvocations().getFirst().getPrompt();
        assertThat(prompt)
                .contains("5:00 PM")
                .contains("Buy groceries")
                .contains("File taxes")
                .containsIgnoringCase("why it is overdue")
                .containsIgnoringCase("restructure");
    }
}
