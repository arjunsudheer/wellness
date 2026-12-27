package com.arjunsudheer.agent;

import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class AgentTraceShipperTest {

    @Test
    void flushesQueuedTraceEntriesToApiLogsEndpoint() {
        RestClient.Builder builder = RestClient.builder().baseUrl("http://api:8080");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();

        server.expect(requestTo("http://api:8080/logs"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(content().contentType(MediaType.APPLICATION_JSON))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("\"source\":\"agent\"")))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("tool.call.response")))
                .andRespond(withSuccess("{\"accepted\":1}", MediaType.APPLICATION_JSON));

        try (var shipper = new AgentTraceShipper(builder.build(), true)) {
            shipper.emit("INFO", "agent.trace", "tool.call.response", "ok", "s1", "tr-1");
            shipper.flushNow();
        }

        server.verify();
    }

    @Test
    void dropsEntriesWhenDisabled() {
        RestClient.Builder builder = RestClient.builder().baseUrl("http://api:8080");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();

        try (var shipper = new AgentTraceShipper(builder.build(), false)) {
            shipper.emit("INFO", "agent.trace", "process.created", "agent=Coach", "s1", "tr-1");
            shipper.flushNow();
        }

        server.verify();
    }
}
