package com.cafeteria.menu.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import com.cafeteria.menu.domain.model.Product;
import com.cafeteria.menu.domain.model.ProductCategory;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ProductPersistenceMapperTest {

    private static final UUID PRODUCT_ID = UUID.fromString("984b9ad9-40c6-4e07-910d-0e5dd9251328");
    private static final Instant CREATED_AT = Instant.parse("2026-11-18T14:00:00Z");
    private static final Instant UPDATED_AT = Instant.parse("2026-11-28T15:30:00Z");

    private final ProductPersistenceMapper mapper = new ProductPersistenceMapper();

    @Test
    void mapsEveryDomainPropertyToPersistenceAndBack() {
        Product product = Product.reconstitute(
                PRODUCT_ID,
                "Natural juice",
                "Fresh seasonal fruit juice.",
                ProductCategory.DRINK,
                4_000,
                false,
                true,
                CREATED_AT,
                UPDATED_AT,
                UPDATED_AT,
                7);

        Product mapped = mapper.toDomain(mapper.toEntity(product));

        assertThat(mapped.id()).isEqualTo(product.id());
        assertThat(mapped.name()).isEqualTo(product.name());
        assertThat(mapped.description()).isEqualTo(product.description());
        assertThat(mapped.category()).isEqualTo(product.category());
        assertThat(mapped.price()).isEqualTo(product.price());
        assertThat(mapped.available()).isEqualTo(product.available());
        assertThat(mapped.retired()).isEqualTo(product.retired());
        assertThat(mapped.createdAt()).isEqualTo(product.createdAt());
        assertThat(mapped.updatedAt()).isEqualTo(product.updatedAt());
        assertThat(mapped.retiredAt()).isEqualTo(product.retiredAt());
        assertThat(mapped.version()).isEqualTo(product.version());
    }
}
