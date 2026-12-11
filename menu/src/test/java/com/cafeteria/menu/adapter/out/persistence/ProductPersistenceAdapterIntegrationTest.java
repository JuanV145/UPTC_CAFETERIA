package com.cafeteria.menu.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cafeteria.menu.application.exception.ConcurrentProductModificationException;
import com.cafeteria.menu.application.exception.ProductAlreadyExistsException;
import com.cafeteria.menu.application.port.in.ProductQuery;
import com.cafeteria.menu.domain.model.Product;
import com.cafeteria.menu.domain.model.ProductCategory;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@DataJpaTest(showSql = false)
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@ImportAutoConfiguration(FlywayAutoConfiguration.class)
@Import(ProductPersistenceAdapter.class)
@Testcontainers(disabledWithoutDocker = true)
class ProductPersistenceAdapterIntegrationTest {

    private static final Instant CREATED_AT = Instant.parse("2026-11-28T15:30:00Z");
    private static final Instant CHANGED_AT = Instant.parse("2026-11-28T16:00:00Z");

    @Container
    private static final PostgreSQLContainer POSTGRES =
            new PostgreSQLContainer("postgres:17.6-alpine");

    @DynamicPropertySource
    static void databaseProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
    }

    @Autowired
    private ProductPersistenceAdapter adapter;

    @Test
    void loadsTheDeterministicSeedData() {
        List<Product> products = adapter.findActive(ProductQuery.all());

        assertThat(products)
                .extracting(Product::name)
                .contains("Almuerzo ejecutivo", "Jugo natural");
    }

    @Test
    void persistsAndFiltersActiveProducts() {
        Product breakfast = newProduct("Breakfast combo", ProductCategory.BREAKFAST, true);
        Product unavailableDrink = newProduct("Cold brew", ProductCategory.DRINK, false);
        adapter.save(breakfast);
        adapter.save(unavailableDrink);

        List<Product> result = adapter.findActive(new ProductQuery(ProductCategory.BREAKFAST, true));

        assertThat(result).extracting(Product::id).contains(breakfast.id());
        assertThat(result).allSatisfy(product -> {
            assertThat(product.category()).isEqualTo(ProductCategory.BREAKFAST);
            assertThat(product.available()).isTrue();
            assertThat(product.retired()).isFalse();
        });
    }

    @Test
    void enforcesCaseInsensitiveUniquenessForActiveNames() {
        adapter.save(newProduct("Seasonal soup", ProductCategory.LUNCH, true));
        Product duplicate = newProduct("SEASONAL SOUP", ProductCategory.LUNCH, true);

        assertThatThrownBy(() -> adapter.save(duplicate))
                .isInstanceOf(ProductAlreadyExistsException.class);
    }

    @Test
    void releasesTheNameAndHidesTheProductAfterRetirement() {
        Product original = adapter.save(newProduct("Daily special", ProductCategory.LUNCH, true));

        adapter.save(original.retire(CHANGED_AT));
        Product replacement = adapter.save(newProduct("daily special", ProductCategory.LUNCH, true));

        assertThat(adapter.findActiveById(original.id())).isEmpty();
        assertThat(adapter.findActiveById(replacement.id())).isPresent();
    }

    @Test
    void reportsAStaleConcurrentUpdate() {
        Product created = adapter.save(newProduct("Fruit bowl", ProductCategory.SNACK, true));
        Product firstReader = adapter.findActiveById(created.id()).orElseThrow();
        Product secondReader = adapter.findActiveById(created.id()).orElseThrow();
        adapter.save(firstReader.changeAvailability(false, CHANGED_AT));

        Product staleChange = secondReader.replace(
                "Large fruit bowl",
                secondReader.description(),
                secondReader.category(),
                secondReader.price(),
                true,
                CHANGED_AT.plusSeconds(60));

        assertThatThrownBy(() -> adapter.save(staleChange))
                .isInstanceOfSatisfying(ConcurrentProductModificationException.class,
                        exception -> assertThat(exception.productId()).isEqualTo(created.id()));
    }

    private static Product newProduct(String name, ProductCategory category, boolean available) {
        return Product.create(
                UUID.randomUUID(),
                name,
                "Integration test product",
                category,
                5_000,
                available,
                CREATED_AT);
    }
}
