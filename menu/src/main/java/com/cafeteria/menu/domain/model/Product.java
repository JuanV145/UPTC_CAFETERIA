package com.cafeteria.menu.domain.model;

import com.cafeteria.menu.domain.exception.ProductNotActiveException;
import com.cafeteria.menu.domain.exception.ProductValidationException;
import java.time.Instant;
import java.util.Locale;
import java.util.UUID;

public final class Product {

    public static final int MAX_NAME_LENGTH = 120;
    public static final int MAX_DESCRIPTION_LENGTH = 500;

    private final UUID id;
    private final String name;
    private final String description;
    private final ProductCategory category;
    private final long price;
    private final boolean available;
    private final boolean retired;
    private final Instant createdAt;
    private final Instant updatedAt;
    private final Instant retiredAt;
    private final long version;

    private Product(
            UUID id,
            String name,
            String description,
            ProductCategory category,
            long price,
            boolean available,
            boolean retired,
            Instant createdAt,
            Instant updatedAt,
            Instant retiredAt,
            long version) {
        this.id = require(id, "id", "Product id is required.");
        this.name = normalizeRequiredText(name, "name", MAX_NAME_LENGTH);
        this.description = normalizeRequiredText(description, "description", MAX_DESCRIPTION_LENGTH);
        this.category = require(category, "category", "Product category is required.");
        this.price = validatePrice(price);
        this.createdAt = require(createdAt, "createdAt", "Creation timestamp is required.");
        this.updatedAt = require(updatedAt, "updatedAt", "Update timestamp is required.");
        validateAuditTimeline(this.createdAt, this.updatedAt, retiredAt);
        validateRetirementState(available, retired, retiredAt);
        this.version = validateVersion(version);
        this.available = available;
        this.retired = retired;
        this.retiredAt = retiredAt;
    }

    public static Product create(
            UUID id,
            String name,
            String description,
            ProductCategory category,
            long price,
            boolean available,
            Instant now) {
        return new Product(
                id,
                name,
                description,
                category,
                price,
                available,
                false,
                now,
                now,
                null,
                0);
    }

    public static Product reconstitute(
            UUID id,
            String name,
            String description,
            ProductCategory category,
            long price,
            boolean available,
            boolean retired,
            Instant createdAt,
            Instant updatedAt,
            Instant retiredAt,
            long version) {
        return new Product(
                id,
                name,
                description,
                category,
                price,
                available,
                retired,
                createdAt,
                updatedAt,
                retiredAt,
                version);
    }

    public Product replace(
            String replacementName,
            String replacementDescription,
            ProductCategory replacementCategory,
            long replacementPrice,
            boolean replacementAvailability,
            Instant now) {
        ensureActive();
        return new Product(
                id,
                replacementName,
                replacementDescription,
                replacementCategory,
                replacementPrice,
                replacementAvailability,
                false,
                createdAt,
                now,
                null,
                version);
    }

    public Product changeAvailability(boolean newAvailability, Instant now) {
        ensureActive();
        return new Product(
                id,
                name,
                description,
                category,
                price,
                newAvailability,
                false,
                createdAt,
                now,
                null,
                version);
    }

    public Product retire(Instant now) {
        ensureActive();
        return new Product(
                id,
                name,
                description,
                category,
                price,
                false,
                true,
                createdAt,
                now,
                now,
                version);
    }

    public String normalizedName() {
        return name.toLowerCase(Locale.ROOT);
    }

    public UUID id() {
        return id;
    }

    public String name() {
        return name;
    }

    public String description() {
        return description;
    }

    public ProductCategory category() {
        return category;
    }

    public long price() {
        return price;
    }

    public boolean available() {
        return available;
    }

    public boolean retired() {
        return retired;
    }

    public Instant createdAt() {
        return createdAt;
    }

    public Instant updatedAt() {
        return updatedAt;
    }

    public Instant retiredAt() {
        return retiredAt;
    }

    public long version() {
        return version;
    }

    private void ensureActive() {
        if (retired) {
            throw new ProductNotActiveException(id);
        }
    }

    private static long validatePrice(long value) {
        if (value < 0) {
            throw new ProductValidationException("price", "Price must be greater than or equal to zero.");
        }
        return value;
    }

    private static long validateVersion(long value) {
        if (value < 0) {
            throw new ProductValidationException("version", "Product version cannot be negative.");
        }
        return value;
    }

    private static String normalizeRequiredText(String value, String field, int maximumLength) {
        if (value == null) {
            throw new ProductValidationException(field, "%s is required.".formatted(capitalize(field)));
        }
        String normalized = value.strip();
        if (normalized.isEmpty()) {
            throw new ProductValidationException(
                    field, "%s must contain at least one non-whitespace character.".formatted(capitalize(field)));
        }
        if (normalized.indexOf('\0') >= 0) {
            throw new ProductValidationException(
                    field, "%s must not contain null characters.".formatted(capitalize(field)));
        }
        if (normalized.length() > maximumLength) {
            throw new ProductValidationException(
                    field, "%s must not exceed %d characters.".formatted(capitalize(field), maximumLength));
        }
        return normalized;
    }

    private static void validateAuditTimeline(Instant createdAt, Instant updatedAt, Instant retiredAt) {
        if (updatedAt.isBefore(createdAt)) {
            throw new ProductValidationException("updatedAt", "Update timestamp cannot precede creation timestamp.");
        }
        if (retiredAt != null && retiredAt.isBefore(createdAt)) {
            throw new ProductValidationException("retiredAt", "Retirement timestamp cannot precede creation timestamp.");
        }
    }

    private static void validateRetirementState(boolean available, boolean retired, Instant retiredAt) {
        if (retired && retiredAt == null) {
            throw new ProductValidationException("retiredAt", "A retired product requires a retirement timestamp.");
        }
        if (!retired && retiredAt != null) {
            throw new ProductValidationException("retiredAt", "An active product cannot have a retirement timestamp.");
        }
        if (retired && available) {
            throw new ProductValidationException("isAvailable", "A retired product cannot be available.");
        }
    }

    private static <T> T require(T value, String field, String issue) {
        if (value == null) {
            throw new ProductValidationException(field, issue);
        }
        return value;
    }

    private static String capitalize(String value) {
        return Character.toUpperCase(value.charAt(0)) + value.substring(1);
    }
}
