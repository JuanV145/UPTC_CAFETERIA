package com.cafeteria.menu.adapter.in.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.UUID;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class CorrelationIdFilter extends OncePerRequestFilter {

    public static final String HEADER_NAME = "X-Correlation-ID";
    public static final String REQUEST_ATTRIBUTE = CorrelationIdFilter.class.getName() + ".correlationId";
    public static final String MDC_KEY = "correlation_id";

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {
        UUID correlationId = parseOrGenerate(request.getHeader(HEADER_NAME));
        request.setAttribute(REQUEST_ATTRIBUTE, correlationId);
        response.setHeader(HEADER_NAME, correlationId.toString());
        MDC.put(MDC_KEY, correlationId.toString());

        try {
            filterChain.doFilter(withCorrelationHeader(request, correlationId), response);
        } finally {
            MDC.remove(MDC_KEY);
        }
    }

    private static UUID parseOrGenerate(String value) {
        if (value != null) {
            try {
                return UUID.fromString(value);
            } catch (IllegalArgumentException ignored) {
                // An invalid external value must not enter the trusted correlation context.
            }
        }
        return UUID.randomUUID();
    }

    private static HttpServletRequest withCorrelationHeader(HttpServletRequest request, UUID correlationId) {
        return new HttpServletRequestWrapper(request) {
            @Override
            public String getHeader(String name) {
                return HEADER_NAME.equalsIgnoreCase(name) ? correlationId.toString() : super.getHeader(name);
            }

            @Override
            public Enumeration<String> getHeaders(String name) {
                return HEADER_NAME.equalsIgnoreCase(name)
                        ? Collections.enumeration(List.of(correlationId.toString()))
                        : super.getHeaders(name);
            }
        };
    }
}
