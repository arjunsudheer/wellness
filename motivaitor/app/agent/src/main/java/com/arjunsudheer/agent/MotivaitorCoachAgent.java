package com.arjunsudheer.agent;

import com.arjunsudheer.agent.dto.CheckInPrompt;
import com.arjunsudheer.agent.dto.CoachPrompt;
import com.arjunsudheer.agent.dto.CoachReply;
import com.embabel.agent.api.annotation.AchievesGoal;
import com.embabel.agent.api.annotation.Action;
import com.embabel.agent.api.annotation.Agent;
import com.embabel.agent.api.common.OperationContext;

@Agent(description = "Helps users manage to-do lists, break down large tasks, and check in daily on overdue items.")
public class MotivaitorCoachAgent {

    private final ToDoTools toDoTools;

    public MotivaitorCoachAgent(ToDoTools toDoTools) {
        this.toDoTools = toDoTools;
    }

    @AchievesGoal(description = "Reply to the user's coaching request using to-do list tools when helpful.")
    @Action
    public CoachReply respondToUser(CoachPrompt input, OperationContext context) {
        String prompt = """
                You are motivAItor, a concise and encouraging to-do list coach.
                Today's date is %s. Use YYYY-MM-DD when creating or updating due dates.
                You can inspect, add, rename, and delete lists, and inspect, add, update, complete/uncomplete, and delete tasks using the provided tools.
                When a user shares a large goal, break it into small actionable tasks with realistic due dates.
                When updating or deleting an existing list or task, list items/groups first if you do not already know the exact ID or name.

                Conversation history:
                %s

                Latest user message:
                %s

                Respond in plain text, concisely, with what you did or your suggested next step.
                """.formatted(input.currentDate(), input.conversationHistory(), input.userMessage());

        // Use generateText rather than createObject so local models like Gemma 4 E2B
        // can reply naturally in plain text without triggering JSON parsing retry loops.
        String text = context.ai()
                .withDefaultLlm()
                .withToolObject(toDoTools)
                .generateText(prompt);

        return new CoachReply(text == null ? "" : text.trim());
    }

    @AchievesGoal(description = "Generate the daily 5:00 PM check-in covering incomplete and overdue tasks.")
    @Action
    public CoachReply generateDailyCheckIn(CheckInPrompt input, OperationContext context) {
        String incomplete = input.incompleteTasks().isEmpty()
                ? "- None"
                : String.join("\n", input.incompleteTasks().stream().map(task -> "- " + task).toList());
        String overdue = input.overdueTasks().isEmpty()
                ? "- None"
                : String.join("\n", input.overdueTasks().stream().map(task -> "- " + task).toList());

        String prompt = """
                You are motivAItor doing your daily 5:00 PM check-in on %s.
                Write a concise, supportive plain-text message that:
                1. Lists the incomplete (upcoming/active) tasks.
                2. Lists any overdue tasks.
                3. For each overdue task, explicitly asks why it is overdue and offers to help restructure, reschedule, or break it into smaller steps.
                Do not modify any tasks yet; wait for the user's reply.

                Incomplete tasks:
                %s

                Overdue tasks:
                %s
                """.formatted(input.currentDate(), incomplete, overdue);

        String text = context.ai()
                .withDefaultLlm()
                .generateText(prompt);

        return new CoachReply(text == null ? "" : text.trim());
    }
}
