package com.cafeteria.menu.domain.exception;

public final class ProductValidationException extends RuntimeException {

    private final String field;

    public ProductValidationException(String field, String issue) {
        super(issue);
        this.field = field;
    }

    public String field() {
        return field;
    }
}

