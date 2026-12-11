package com.cafeteria.menu.application.exception;

import java.util.UUID;

public final class ConcurrentProductModificationException extends RuntimeException {

    private final UUID productId;

    public ConcurrentProductModificationException(UUID productId, Throwable cause) {
        super("Product %s was modified concurrently.".formatted(productId), cause);
        this.productId = productId;
    }

    public UUID productId() {
        return productId;
    }
}
