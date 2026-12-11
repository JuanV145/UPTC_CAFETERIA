package com.cafeteria.menu.domain.exception;

import java.util.UUID;

public final class ProductNotActiveException extends RuntimeException {

    private final UUID productId;

    public ProductNotActiveException(UUID productId) {
        super("Product %s is not active".formatted(productId));
        this.productId = productId;
    }

    public UUID productId() {
        return productId;
    }
}

