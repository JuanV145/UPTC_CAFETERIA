package com.cafeteria.menu.adapter.in.web;

import com.cafeteria.menu.application.port.in.CreateProductCommand;
import com.cafeteria.menu.application.port.in.ProductQuery;
import com.cafeteria.menu.application.port.in.ReplaceProductCommand;
import com.cafeteria.menu.generated.model.CreateProductRequest;
import com.cafeteria.menu.generated.model.ReplaceProductRequest;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;

final class ProductRestMapper {

    CreateProductCommand toCommand(CreateProductRequest request) {
        return new CreateProductCommand(
                request.getName(),
                request.getDescription(),
                toDomainCategory(request.getCategory()),
                request.getPrice(),
                request.getIsAvailable());
    }

    ReplaceProductCommand toCommand(ReplaceProductRequest request) {
        return new ReplaceProductCommand(
                request.getName(),
                request.getDescription(),
                toDomainCategory(request.getCategory()),
                request.getPrice(),
                request.getIsAvailable());
    }

    ProductQuery toQuery(com.cafeteria.menu.generated.model.ProductCategory category, Boolean available) {
        return new ProductQuery(category == null ? null : toDomainCategory(category), available);
    }

    com.cafeteria.menu.generated.model.Product toResponse(com.cafeteria.menu.domain.model.Product product) {
        return new com.cafeteria.menu.generated.model.Product(
                product.id(),
                product.name(),
                product.description(),
                com.cafeteria.menu.generated.model.ProductCategory.fromValue(product.category().name()),
                product.price(),
                product.available(),
                product.retired(),
                toOffsetDateTime(product.createdAt()),
                toOffsetDateTime(product.updatedAt()),
                product.retiredAt() == null ? null : toOffsetDateTime(product.retiredAt()));
    }

    private static com.cafeteria.menu.domain.model.ProductCategory toDomainCategory(
            com.cafeteria.menu.generated.model.ProductCategory category) {
        return com.cafeteria.menu.domain.model.ProductCategory.valueOf(category.getValue());
    }

    private static OffsetDateTime toOffsetDateTime(java.time.Instant instant) {
        return OffsetDateTime.ofInstant(instant, ZoneOffset.UTC);
    }
}
