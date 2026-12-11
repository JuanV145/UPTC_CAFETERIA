package com.cafeteria.menu.adapter.in.security;

import com.cafeteria.menu.adapter.in.web.CorrelationIdFilter;
import com.cafeteria.menu.generated.model.ErrorResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import tools.jackson.databind.ObjectMapper;

final class SecurityErrorResponseWriter {

    private final ObjectMapper objectMapper;
    private final Clock clock;

    SecurityErrorResponseWriter(ObjectMapper objectMapper, Clock clock) {
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    void write(
            HttpServletRequest request,
            HttpServletResponse response,
            HttpStatus status,
            String code,
            String message) throws IOException {
        UUID correlationId = correlationId(request);
        ErrorResponse body = new ErrorResponse(
                OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC),
                status.value(),
                status.getReasonPhrase(),
                code,
                message,
                request.getRequestURI(),
                correlationId,
                List.of());

        response.setStatus(status.value());
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.setHeader(CorrelationIdFilter.HEADER_NAME, correlationId.toString());
        objectMapper.writeValue(response.getOutputStream(), body);
    }

    private static UUID correlationId(HttpServletRequest request) {
        Object value = request.getAttribute(CorrelationIdFilter.REQUEST_ATTRIBUTE);
        return value instanceof UUID id ? id : UUID.randomUUID();
    }

}
