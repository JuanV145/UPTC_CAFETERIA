package com.cafeteria.menu.adapter.in.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.UUID;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

final class TrustedGatewayAuthenticationFilter extends OncePerRequestFilter {

    static final String USER_ID_HEADER = "X-User-ID";
    static final String USER_ROLE_HEADER = "X-User-Role";
    static final String GATEWAY_SECRET_HEADER = "X-Gateway-Secret";

    private final byte[] expectedSecret;

    TrustedGatewayAuthenticationFilter(String expectedSecret) {
        this.expectedSecret = expectedSecret.getBytes(StandardCharsets.UTF_8);
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !request.getRequestURI().startsWith("/api/v1");
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {
        authenticate(request);
        filterChain.doFilter(request, response);
    }

    private void authenticate(HttpServletRequest request) {
        if (!hasValidSecret(request.getHeader(GATEWAY_SECRET_HEADER))) {
            SecurityContextHolder.clearContext();
            return;
        }

        try {
            UUID userId = UUID.fromString(request.getHeader(USER_ID_HEADER));
            TrustedRole role = TrustedRole.valueOf(request.getHeader(USER_ROLE_HEADER));
            TrustedUser principal = new TrustedUser(userId, role);
            var authority = new SimpleGrantedAuthority("ROLE_" + role.name());
            var authentication = UsernamePasswordAuthenticationToken.authenticated(
                    principal, null, List.of(authority));
            SecurityContext context = SecurityContextHolder.createEmptyContext();
            context.setAuthentication(authentication);
            SecurityContextHolder.setContext(context);
        } catch (IllegalArgumentException | NullPointerException exception) {
            SecurityContextHolder.clearContext();
        }
    }

    private boolean hasValidSecret(String suppliedSecret) {
        return suppliedSecret != null && MessageDigest.isEqual(
                expectedSecret,
                suppliedSecret.getBytes(StandardCharsets.UTF_8));
    }
}
