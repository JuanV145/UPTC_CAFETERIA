package com.cafeteria.menu.adapter.in.web;

import java.sql.Connection;
import java.sql.SQLException;
import javax.sql.DataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
final class DatabaseReadinessProbe implements ReadinessProbe {

    private static final Logger LOGGER = LoggerFactory.getLogger(DatabaseReadinessProbe.class);
    private static final int VALIDATION_TIMEOUT_SECONDS = 2;

    private final DataSource dataSource;

    DatabaseReadinessProbe(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    @Override
    public boolean isReady() {
        try (Connection connection = dataSource.getConnection()) {
            return connection.isValid(VALIDATION_TIMEOUT_SECONDS);
        } catch (SQLException exception) {
            LOGGER.warn("Database readiness evaluation failed: {}", exception.getClass().getSimpleName());
            return false;
        }
    }
}
