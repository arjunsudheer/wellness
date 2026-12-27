package com.arjunsudheer.agent;

import com.arjunsudheer.agent.dto.CoachPrompt;
import com.arjunsudheer.agent.dto.CoachReply;
import com.embabel.agent.api.annotation.AchievesGoal;
import com.embabel.agent.api.annotation.Action;
import com.embabel.agent.api.annotation.Agent;
import com.embabel.agent.api.common.OperationContext;

/**
 * Embabel coaching agent that helps users inspect, organize, and break down to-do items.
 */
@Agent(description = "Helps users manage to-do lists, break down large tasks, and check in daily on overdue items.")
public class MotivaitorCoachAgent {

    private final ToDoTools toDoTools;

    /**
     * Creates the coach agent with access to scoped to-do REST tools.
     *
     * @param toDoTools LLM tool object delegating to the core API
     */
    public MotivaitorCoachAgent(ToDoTools toDoTools) {
        this.toDoTools = toDoTools;
    }

    /**
     * Generates a plain-text coaching reply using conversation history and to-do tools.
     *
     * <p>Tools remain attached even for daily check-in sessions so the agent can answer
     * follow-up queries about lists and tasks.
     *
     * @param input   date, prior transcript, and latest prompt
     * @param context Embabel operation context providing LLM access
     * @return trimmed plain-text reply
     */
    @AchievesGoal(description = "Reply to the user's coaching request using to-do list tools when helpful.")
    @Action
    public CoachReply respondToUser(CoachPrompt input, OperationContext context) {
        String prompt = """
                You are motivAItor, a concise and encouraging to-do list coach.
                Today's date is %s. Use YYYY-MM-DD when creating or updating due dates.
                You can inspect, add, rename, and delete lists, and inspect, add, update, complete/uncomplete, and delete tasks using the provided tools.
                When a user shares a large goal, break it into small actionable tasks with realistic due dates.
                When updating or deleting an existing list or task, list items/groups first if you do not already know the exact ID or name.
                If the prompt asks for a daily check-in or instructs you not to modify any tasks yet, you may still use read-only tools to answer queries, but avoid calling mutating tools until the user confirms.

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
}
