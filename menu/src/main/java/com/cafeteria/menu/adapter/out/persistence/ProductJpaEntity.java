package com.cafeteria.menu.adapter.out.persistence;

import com.cafeteria.menu.domain.model.ProductCategory;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "products")
class ProductJpaEntity {

    @Id
    private UUID id;

    @Column(nullable = false, length = 120)
    private String name;

    @Column(name = "normalized_name", nullable = false, insertable = false, updatable = false, length = 120)
    private String normalizedName;

    @Column(nullable = false, length = 500)
    private String description;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private ProductCategory category;

    @Column(nullable = false)
    private long price;

    @Column(name = "is_available", nullable = false)
    private boolean available;

    @Column(name = "is_retired", nullable = false)
    private boolean retired;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Column(name = "retired_at")
    private Instant retiredAt;

    @Version
    @Column(nullable = false)
    private long version;

    protected ProductJpaEntity() {}

    ProductJpaEntity(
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
        this.id = id;
        this.name = name;
        this.description = description;
        this.category = category;
        this.price = price;
        this.available = available;
        this.retired = retired;
        this.createdAt = createdAt;
        this.updatedAt = updatedAt;
        this.retiredAt = retiredAt;
        this.version = version;
    }

    UUID id() {
        return id;
    }

    String name() {
        return name;
    }

    String description() {
        return description;
    }

    ProductCategory category() {
        return category;
    }

    long price() {
        return price;
    }

    boolean available() {
        return available;
    }

    boolean retired() {
        return retired;
    }

    Instant createdAt() {
        return createdAt;
    }

    Instant updatedAt() {
        return updatedAt;
    }

    Instant retiredAt() {
        return retiredAt;
    }

    long version() {
        return version;
    }
}
