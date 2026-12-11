package com.cafeteria.menu.application.port.out;

import java.util.UUID;

@FunctionalInterface
public interface ProductIdGenerator {

    UUID nextId();
}
