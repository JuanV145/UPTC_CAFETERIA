package com.cafeteria.menu.adapter.out.persistence;

import com.cafeteria.menu.domain.model.Product;

final class ProductPersistenceMapper {

    ProductJpaEntity toEntity(Product product) {
        return new ProductJpaEntity(
                product.id(),
                product.name(),
                product.description(),
                product.category(),
                product.price(),
                product.available(),
                product.retired(),
                product.createdAt(),
                product.updatedAt(),
                product.retiredAt(),
                product.version());
    }

    Product toDomain(ProductJpaEntity entity) {
        return Product.reconstitute(
                entity.id(),
                entity.name(),
                entity.description(),
                entity.category(),
                entity.price(),
                entity.available(),
                entity.retired(),
                entity.createdAt(),
                entity.updatedAt(),
                entity.retiredAt(),
                entity.version());
    }
}
