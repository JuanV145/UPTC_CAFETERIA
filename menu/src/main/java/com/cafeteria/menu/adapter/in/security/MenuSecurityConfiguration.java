package com.cafeteria.menu.adapter.in.security;

import java.time.Clock;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import tools.jackson.databind.ObjectMapper;

@Configuration(proxyBeanMethods = false)
@EnableWebSecurity
@EnableConfigurationProperties(MenuSecurityProperties.class)
public class MenuSecurityConfiguration {

    @Bean
    SecurityErrorResponseWriter securityErrorResponseWriter(ObjectMapper objectMapper, Clock clock) {
        return new SecurityErrorResponseWriter(objectMapper, clock);
    }

    @Bean
    SecurityFilterChain menuSecurityFilterChain(
            HttpSecurity http,
            MenuSecurityProperties properties,
            SecurityErrorResponseWriter errorWriter) throws Exception {
        TrustedGatewayAuthenticationFilter authenticationFilter =
                new TrustedGatewayAuthenticationFilter(properties.gatewaySecret());

        return http
                .csrf(AbstractHttpConfigurer::disable)
                .cors(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .exceptionHandling(exceptions -> exceptions
                        .authenticationEntryPoint((request, response, exception) -> errorWriter.write(
                                request,
                                response,
                                HttpStatus.UNAUTHORIZED,
                                "UNAUTHORIZED",
                                "Valid trusted gateway credentials are required."))
                        .accessDeniedHandler((request, response, exception) -> errorWriter.write(
                                request,
                                response,
                                HttpStatus.FORBIDDEN,
                                "FORBIDDEN",
                                "The authenticated identity does not have permission to perform this operation.")))
                .authorizeHttpRequests(authorize -> authorize
                        .requestMatchers(
                                "/health",
                                "/openapi.yaml",
                                "/swagger-ui",
                                "/swagger-ui/**",
                                "/webjars/swagger-ui/**")
                            .permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/products", "/api/v1/products/**")
                            .hasAnyRole("CUSTOMER", "CAFETERIA", "ADMIN", "SERVICE")
                        .requestMatchers(HttpMethod.POST, "/api/v1/products").hasRole("ADMIN")
                        .requestMatchers(HttpMethod.PUT, "/api/v1/products/*").hasRole("ADMIN")
                        .requestMatchers(HttpMethod.DELETE, "/api/v1/products/*").hasRole("ADMIN")
                        .requestMatchers(HttpMethod.PATCH, "/api/v1/products/*/availability")
                            .hasAnyRole("CAFETERIA", "ADMIN")
                        .requestMatchers("/api/v1/**").denyAll()
                        .anyRequest().permitAll())
                .addFilterBefore(authenticationFilter, AnonymousAuthenticationFilter.class)
                .build();
    }
}
