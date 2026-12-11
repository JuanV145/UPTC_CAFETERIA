package com.cafeteria.menu.adapter.in.web;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class HealthControllerTest {

    private static final Instant NOW = Instant.parse("2026-11-28T15:30:00Z");
    private static final UUID CORRELATION_ID =
            UUID.fromString("8af32b6c-760f-42d3-a120-9c386683ca2e");
    private static final Clock CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);

    @Test
    void reportsUpWhenAllRequiredDependenciesAreReady() throws Exception {
        MockMvc mockMvc = mockMvc(() -> true);

        mockMvc.perform(get("/health")
                        .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(header().string(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID.toString()))
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.service").value("menu-service"))
                .andExpect(jsonPath("$.timestamp").value("2026-11-28T15:30:00Z"));
    }

    @Test
    void reportsServiceNotReadyWithoutExposingDependencyDetails() throws Exception {
        MockMvc mockMvc = mockMvc(() -> false);

        mockMvc.perform(get("/health")
                        .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID))
                .andExpect(status().isServiceUnavailable())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(header().string(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID.toString()))
                .andExpect(jsonPath("$.status").value(503))
                .andExpect(jsonPath("$.code").value("SERVICE_NOT_READY"))
                .andExpect(jsonPath("$.message").value("The Menu Service is not ready."))
                .andExpect(jsonPath("$.path").value("/health"))
                .andExpect(jsonPath("$.correlationId").value(CORRELATION_ID.toString()))
                .andExpect(jsonPath("$.details").isEmpty())
                .andExpect(content().string(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("database"))));
    }

    private static MockMvc mockMvc(ReadinessProbe readinessProbe) {
        return MockMvcBuilders.standaloneSetup(new HealthController(readinessProbe, CLOCK))
                .setControllerAdvice(new ProductRestExceptionHandler(CLOCK))
                .addFilters(new CorrelationIdFilter())
                .build();
    }
}
