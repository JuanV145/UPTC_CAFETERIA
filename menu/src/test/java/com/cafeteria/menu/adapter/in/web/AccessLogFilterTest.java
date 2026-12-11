package com.cafeteria.menu.adapter.in.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

class AccessLogFilterTest {

    private static final UUID CORRELATION_ID =
            UUID.fromString("8af32b6c-760f-42d3-a120-9c386683ca2e");

    @Test
    void logsRequestMetadataAndExcludesSensitiveInput() throws Exception {
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        Logger logger = (Logger) LoggerFactory.getLogger(AccessLogFilter.class);
        logger.addAppender(appender);
        appender.start();

        try {
            MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new StubController())
                    .addFilters(new CorrelationIdFilter(), new AccessLogFilter())
                    .build();

            mockMvc.perform(post("/observability?privateQuery=secret-query-value")
                            .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID)
                            .header("Authorization", "Bearer secret-token")
                            .header("X-Gateway-Secret", "secret-gateway-value")
                            .contentType(MediaType.TEXT_PLAIN)
                            .content("secret-request-body"))
                    .andExpect(status().isNoContent());

            ILoggingEvent event = appender.list.stream()
                    .filter(candidate -> AccessLogFilter.LOG_MESSAGE.equals(candidate.getFormattedMessage()))
                    .findFirst()
                    .orElseThrow();
            Map<String, Object> fields = event.getKeyValuePairs().stream()
                    .collect(Collectors.toMap(pair -> pair.key, pair -> pair.value));

            assertThat(event.getMDCPropertyMap())
                    .containsEntry(CorrelationIdFilter.MDC_KEY, CORRELATION_ID.toString());
            assertThat(fields)
                    .containsEntry("event", "http_access")
                    .containsEntry("http_method", "POST")
                    .containsEntry("http_path", "/observability")
                    .containsEntry("http_status", 204);
            assertThat(fields.get("duration_ms")).isInstanceOf(Long.class);
            assertThat((Long) fields.get("duration_ms")).isNotNegative();
            assertThat(event.getFormattedMessage() + fields)
                    .doesNotContain("secret-query-value")
                    .doesNotContain("secret-token")
                    .doesNotContain("secret-gateway-value")
                    .doesNotContain("secret-request-body");
        } finally {
            appender.stop();
            logger.detachAppender(appender);
        }
    }

    @RestController
    static class StubController {

        @PostMapping("/observability")
        @ResponseStatus(HttpStatus.NO_CONTENT)
        void receive(@RequestBody String ignoredBody) {}
    }
}
