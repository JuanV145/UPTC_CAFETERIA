package com.cafeteria.menu;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class ArchitectureSmokeTest {

    @Test
    void testInfrastructureIsAvailable() {
        assertThat(MenuServiceApplication.class).isNotNull();
    }
}
