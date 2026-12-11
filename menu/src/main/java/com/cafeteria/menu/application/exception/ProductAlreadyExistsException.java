package com.cafeteria.menu.application.exception;

public final class ProductAlreadyExistsException extends RuntimeException {

    private final String normalizedName;

    public ProductAlreadyExistsException(String normalizedName) {
        super("An active product with the same name already exists.");
        this.normalizedName = normalizedName;
    }

    public String normalizedName() {
        return normalizedName;
    }
}
