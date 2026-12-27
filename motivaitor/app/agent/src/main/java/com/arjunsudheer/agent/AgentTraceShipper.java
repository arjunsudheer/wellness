package com.arjunsudheer.agent;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import com.arjunsudheer.agent.dto.LogBatchRequest;
import com.arjunsudheer.agent.dto.LogBatchRequest.LogEntry;

import jakarta.annotation.PreDestroy;

/**
 * Ships structured agent trace entries asynchronously to the core API's {@code POST /logs}
 * endpoint without weakening the agent sandbox (no direct host filesystem mounts required).
 */
@Component
public class AgentTraceShipper implements AutoCloseable {

    private static final Logger log = LoggerFactory.getLogger(AgentTraceShipper.class);
    static final int MAX_QUEUE_SIZE = 512;
    static final int MAX_BATCH_SIZE = 50;

    private final RestClient restClient;
    private final boolean enabled;
    private final BlockingQueue<LogEntry> queue = new ArrayBlockingQueue<>(MAX_QUEUE_SIZE);
    private final AtomicBoolean running = new AtomicBoolean(true);
    private final Thread worker;

    /**
     * Creates a shipper targeting the core API over the internal Docker network.
     *
     * @param apiBaseUrl base URL of the core API service
     * @param enabled    whether remote shipping is enabled
     */
    @Autowired
    public AgentTraceShipper(
            @Value("${app.api.base-url:http://localhost:8080}") String apiBaseUrl,
            @Value("${app.logging.enabled:true}") boolean enabled) {
        this(buildDefaultRestClient(apiBaseUrl), enabled);
    }

    // Package-private seam allows unit tests to inspect HTTP payloads without a background network call.
    AgentTraceShipper(RestClient restClient, boolean enabled) {
        this.restClient = restClient;
        this.enabled = enabled;
        if (enabled) {
            this.worker = Thread.ofPlatform()
                    .name("agent-trace-shipper")
                    .daemon(true)
                    .start(this::drainLoop);
        } else {
            this.worker = null;
        }
    }

    /**
     * Enqueues a single agent trace entry for asynchronous shipping. Drops entries silently
     * if shipping is disabled or the bounded queue is full so agent execution is never blocked.
     *
     * @param level     severity level ({@code "DEBUG"}, {@code "INFO"}, {@code "WARN"}, {@code "ERROR"})
     * @param logger    logical logger name
     * @param event     short trace event identifier
     * @param message   trace message
     * @param sessionId conversation session ID
     * @param traceId   correlation trace ID
     */
    public void emit(
            String level,
            String logger,
            String event,
            String message,
            String sessionId,
            String traceId) {
        if (!enabled || !running.get()) {
            return;
        }
        LogEntry entry = new LogEntry(
                "agent",
                level,
                logger,
                event,
                message,
                sessionId,
                traceId,
                Instant.now().toString());
        queue.offer(entry);
    }

    /**
     * Flushes any currently queued entries synchronously (used on shutdown and in tests).
     */
    void flushNow() {
        List<LogEntry> batch = new ArrayList<>(MAX_BATCH_SIZE);
        while (queue.drainTo(batch, MAX_BATCH_SIZE) > 0) {
            sendBatch(batch);
            batch.clear();
        }
    }

    @Override
    @PreDestroy
    public void close() {
        if (!running.compareAndSet(true, false)) {
            return;
        }
        if (worker != null) {
            worker.interrupt();
            try {
                worker.join(1_000);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private void drainLoop() {
        List<LogEntry> batch = new ArrayList<>(MAX_BATCH_SIZE);
        while (running.get()) {
            try {
                LogEntry first = queue.poll(500, TimeUnit.MILLISECONDS);
                if (first == null) {
                    continue;
                }
                batch.add(first);
                queue.drainTo(batch, MAX_BATCH_SIZE - 1);
                sendBatch(batch);
                batch.clear();
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                break;
            }
        }
    }

    private void sendBatch(List<LogEntry> batch) {
        if (batch.isEmpty()) {
            return;
        }
        try {
            restClient.post()
                    .uri("/logs")
                    .body(new LogBatchRequest(List.copyOf(batch)))
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientException ex) {
            // Only log locally at debug level to avoid feedback loops or noisy stack traces.
            log.debug("Failed to ship {} agent trace event(s) to API: {}", batch.size(), ex.getMessage());
        }
    }

    private static RestClient buildDefaultRestClient(String apiBaseUrl) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(2_000);
        factory.setReadTimeout(3_000);
        return RestClient.builder()
                .baseUrl(apiBaseUrl)
                .requestFactory(factory)
                .build();
    }
}
