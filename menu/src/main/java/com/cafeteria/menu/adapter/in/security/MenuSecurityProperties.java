package com.cafeteria.menu.adapter.in.security;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("menu.security")
public record MenuSecurityProperties(String gatewaySecret) {

    public MenuSecurityProperties {
        if (gatewaySecret == null || gatewaySecret.isBlank()) {
            throw new IllegalArgumentException("menu.security.gateway-secret must not be blank");
        }
    }
}
