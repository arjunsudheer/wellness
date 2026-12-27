package com.arjunsudheer.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class ToDoToolsTest {

    private MockRestServiceServer server;
    private ToDoTools tools;

    @BeforeEach
    void setUp() {
        RestClient.Builder builder = RestClient.builder().baseUrl("http://localhost:8080");
        server = MockRestServiceServer.bindTo(builder).build();
        Clock fixedClock = Clock.fixed(Instant.parse("2026-12-27T18:00:00Z"), ZoneOffset.UTC);
        tools = new ToDoTools(builder.build(), fixedClock);
    }

    @Test
    void listToDoGroupsFormatsIdsAndNames() {
        server.expect(requestTo("http://localhost:8080/getToDoLists"))
                .andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess("{\"0\":\"My Tasks\"}", MediaType.APPLICATION_JSON));

        assertThat(tools.listToDoGroups()).contains("0: My Tasks");
        server.verify();
    }

    @Test
    void addToDoGroupDefaultsBlankName() {
        server.expect(requestTo("http://localhost:8080/addToDoList"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(content().json("{\"name\":\"Untitled List\"}"))
                .andRespond(withSuccess("{\"id\":1,\"name\":\"Untitled List\"}", MediaType.APPLICATION_JSON));

        assertThat(tools.addToDoGroup("  ")).contains("Untitled List").contains("id=1");
        server.verify();
    }

    @Test
    void renameToDoGroupProtectsDefaultAndRenamesCustom() {
        server.expect(requestTo("http://localhost:8080/getToDoLists"))
                .andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess("{\"0\":\"My Tasks\",\"2\":\"Work\"}", MediaType.APPLICATION_JSON));
        assertThat(tools.renameToDoGroup("My Tasks", "Other")).contains("Cannot rename");
        server.verify();

        server.reset();
        server.expect(requestTo("http://localhost:8080/getToDoLists"))
                .andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess("{\"0\":\"My Tasks\",\"2\":\"Work\"}", MediaType.APPLICATION_JSON));
        server.expect(requestTo("http://localhost:8080/updateToDoList"))
                .andExpect(method(HttpMethod.PATCH))
                .andExpect(content().json("{\"id\":2,\"name\":\"Projects\"}"))
                .andRespond(withSuccess("{\"id\":2,\"name\":\"Projects\"}", MediaType.APPLICATION_JSON));

        assertThat(tools.renameToDoGroup("Work", "Projects")).contains("Renamed list 'Work' to 'Projects'");
        server.verify();
    }

    @Test
    void deleteToDoGroupProtectsDefaultAndDeletesCustom() {
        server.expect(requestTo("http://localhost:8080/getToDoLists"))
                .andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess("{\"0\":\"My Tasks\",\"3\":\"Temp\"}", MediaType.APPLICATION_JSON));
        assertThat(tools.deleteToDoGroup("My Tasks")).contains("Cannot delete");
        server.verify();

        server.reset();
        server.expect(requestTo("http://localhost:8080/getToDoLists"))
                .andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess("{\"0\":\"My Tasks\",\"3\":\"Temp\"}", MediaType.APPLICATION_JSON));
        server.expect(requestTo("http://localhost:8080/deleteToDoList?id=3"))
                .andExpect(method(HttpMethod.DELETE))
                .andRespond(withSuccess());

        assertThat(tools.deleteToDoGroup("Temp")).contains("Deleted list 'Temp'");
        server.verify();
    }

    @Test
    void listToDoItemsUsesPersistedStatusForAllAndFiltered() {
        server.expect(requestTo("http://localhost:8080/getToDoLists"))
                .andRespond(withSuccess("{\"0\":\"My Tasks\",\"1\":\"Work\"}", MediaType.APPLICATION_JSON));
        server.expect(requestTo("http://localhost:8080/getToDoItems"))
                .andRespond(withSuccess(
                        "[{\"id\":10,\"name\":\"Old task\",\"date\":\"2026-12-20\",\"completed\":false,\"status\":\"Overdue\",\"belongsTo\":\"0\"},"
                                + "{\"id\":11,\"name\":\"Future task\",\"date\":\"2026-12-30\",\"completed\":false,\"status\":\"Active\",\"belongsTo\":\"1\"}]",
                        MediaType.APPLICATION_JSON));

        String all = tools.listToDoItems("");
        assertThat(all).contains("[id=10] Old task").contains("status=Overdue");
        assertThat(all).contains("[id=11] Future task").contains("status=Active");
        server.verify();

        server.reset();
        server.expect(requestTo("http://localhost:8080/getToDoLists"))
                .andRespond(withSuccess("{\"0\":\"My Tasks\",\"1\":\"Work\"}", MediaType.APPLICATION_JSON));
        server.expect(requestTo("http://localhost:8080/getToDoItems?id=1"))
                .andRespond(withSuccess(
                        "[{\"id\":11,\"name\":\"Future task\",\"date\":\"2026-12-30\",\"completed\":false,\"status\":\"Active\",\"belongsTo\":\"1\"}]",
                        MediaType.APPLICATION_JSON));

        assertThat(tools.listToDoItems("Work")).contains("Future task").doesNotContain("Old task");
        server.verify();
    }

    @Test
    void addToDoItemDefaultsDueDateAndGroupAndRejectsUnknownListOrBadDate() {
        server.expect(requestTo("http://localhost:8080/addToDoItem"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(content().json("{\"name\":\"Meditate\",\"dueDate\":\"2026-12-27\",\"status\":\"Active\",\"belongsTo\":0}"))
                .andRespond(withSuccess(
                        "{\"id\":5,\"name\":\"Meditate\",\"date\":\"2026-12-27\",\"completed\":false,\"status\":\"Active\",\"belongsTo\":\"0\"}",
                        MediaType.APPLICATION_JSON));

        assertThat(tools.addToDoItem("Meditate", "", "")).contains("id=5").contains("2026-12-27");
        assertThat(tools.addToDoItem("Bad date", "tomorrow", "")).contains("YYYY-MM-DD");
        server.verify();

        server.reset();
        server.expect(requestTo("http://localhost:8080/getToDoLists"))
                .andRespond(withSuccess("{\"0\":\"My Tasks\"}", MediaType.APPLICATION_JSON));
        assertThat(tools.addToDoItem("Orphan", "2026-12-28", "Nonexistent"))
                .isEqualTo("List 'Nonexistent' was not found.");
        server.verify();
    }

    @Test
    void updateToDoItemSupportsPartialUpdates() {
        server.expect(requestTo("http://localhost:8080/getToDoItems"))
                .andRespond(withSuccess(
                        "[{\"id\":7,\"name\":\"Draft plan\",\"date\":\"2026-12-20\",\"completed\":false,\"status\":\"Overdue\",\"belongsTo\":\"0\"}]",
                        MediaType.APPLICATION_JSON));
        server.expect(requestTo("http://localhost:8080/updateToDoItem"))
                .andExpect(method(HttpMethod.PATCH))
                .andExpect(content().json("{\"id\":7,\"name\":\"Draft plan\",\"dueDate\":\"2026-12-30\",\"status\":\"Active\"}"))
                .andRespond(withSuccess(
                        "{\"id\":7,\"name\":\"Draft plan\",\"date\":\"2026-12-30\",\"completed\":false,\"status\":\"Active\",\"belongsTo\":\"0\"}",
                        MediaType.APPLICATION_JSON));

        assertThat(tools.updateToDoItem(7, "", "2026-12-30", ""))
                .contains("Updated task id=7")
                .contains("2026-12-30")
                .contains("status=Active");
        server.verify();
    }

    @Test
    void setToDoItemCompletionMarksTaskCompletedAndIncomplete() {
        String itemsJson = "[{\"id\":8,\"name\":\"Pay bill\",\"date\":\"2026-12-28\",\"completed\":false,\"status\":\"Active\",\"belongsTo\":\"0\"},"
                + "{\"id\":9,\"name\":\"Finished future\",\"date\":\"2026-12-30\",\"completed\":true,\"status\":\"Completed\",\"belongsTo\":\"0\"},"
                + "{\"id\":10,\"name\":\"Finished past\",\"date\":\"2026-12-20\",\"completed\":true,\"status\":\"Completed\",\"belongsTo\":\"0\"}]";

        server.expect(requestTo("http://localhost:8080/getToDoItems"))
                .andRespond(withSuccess(itemsJson, MediaType.APPLICATION_JSON));
        server.expect(requestTo("http://localhost:8080/updateToDoItem"))
                .andExpect(content().json("{\"id\":8,\"name\":\"Pay bill\",\"dueDate\":\"2026-12-28\",\"status\":\"Completed\"}"))
                .andRespond(withSuccess("{\"id\":8,\"name\":\"Pay bill\",\"date\":\"2026-12-28\",\"completed\":true,\"status\":\"Completed\",\"belongsTo\":\"0\"}", MediaType.APPLICATION_JSON));
        assertThat(tools.setToDoItemCompletion(8, true)).contains("status=Completed");
        server.verify();

        server.reset();
        server.expect(requestTo("http://localhost:8080/getToDoItems"))
                .andRespond(withSuccess(itemsJson, MediaType.APPLICATION_JSON));
        server.expect(requestTo("http://localhost:8080/updateToDoItem"))
                .andExpect(content().json("{\"id\":9,\"name\":\"Finished future\",\"dueDate\":\"2026-12-30\",\"status\":\"Active\"}"))
                .andRespond(withSuccess("{\"id\":9,\"name\":\"Finished future\",\"date\":\"2026-12-30\",\"completed\":false,\"status\":\"Active\",\"belongsTo\":\"0\"}", MediaType.APPLICATION_JSON));
        assertThat(tools.setToDoItemCompletion(9, false)).contains("status=Active");
        server.verify();

        server.reset();
        server.expect(requestTo("http://localhost:8080/getToDoItems"))
                .andRespond(withSuccess(itemsJson, MediaType.APPLICATION_JSON));
        server.expect(requestTo("http://localhost:8080/updateToDoItem"))
                .andExpect(content().json("{\"id\":10,\"name\":\"Finished past\",\"dueDate\":\"2026-12-20\",\"status\":\"Overdue\"}"))
                .andRespond(withSuccess("{\"id\":10,\"name\":\"Finished past\",\"date\":\"2026-12-20\",\"completed\":false,\"status\":\"Overdue\",\"belongsTo\":\"0\"}", MediaType.APPLICATION_JSON));
        assertThat(tools.setToDoItemCompletion(10, false)).contains("status=Overdue");
        server.verify();
    }

    @Test
    void deleteToDoItemAndDeleteCompletedCallEndpoints() {
        server.expect(requestTo("http://localhost:8080/deleteToDoItem?id=9"))
                .andExpect(method(HttpMethod.DELETE))
                .andRespond(withSuccess());
        assertThat(tools.deleteToDoItem(9)).contains("Deleted task id=9");
        server.verify();

        server.reset();
        server.expect(requestTo("http://localhost:8080/deleteCompletedToDoItems"))
                .andExpect(method(HttpMethod.DELETE))
                .andRespond(withSuccess("{\"deletedCount\":4}", MediaType.APPLICATION_JSON));
        assertThat(tools.deleteCompletedToDoItems()).contains("Deleted 4 completed");
        server.verify();
    }
}
