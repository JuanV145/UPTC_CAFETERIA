package com.cafeteria.menu.application.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cafeteria.menu.application.exception.ProductAlreadyExistsException;
import com.cafeteria.menu.application.exception.ProductNotFoundException;
import com.cafeteria.menu.application.port.in.CreateProductCommand;
import com.cafeteria.menu.application.port.in.ProductQuery;
import com.cafeteria.menu.application.port.in.ReplaceProductCommand;
import com.cafeteria.menu.application.port.out.ProductRepository;
import com.cafeteria.menu.domain.model.Product;
import com.cafeteria.menu.domain.model.ProductCategory;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class ProductServiceTest {

    private static final UUID PRODUCT_ID = UUID.fromString("94e4c10e-1332-48f9-b50f-d8eeae97d2e0");
    private static final Instant INITIAL_TIME = Instant.parse("2026-11-18T14:00:00Z");
    private static final Instant CURRENT_TIME = Instant.parse("2026-11-28T15:30:00Z");

    private FakeProductRepository repository;
    private ProductService service;

    @BeforeEach
    void setUp() {
        repository = new FakeProductRepository();
        service = new ProductService(
                repository,
                () -> PRODUCT_ID,
                Clock.fixed(CURRENT_TIME, ZoneOffset.UTC));
    }

    @Test
    void listsOnlyProductsReturnedForTheRequestedFilters() {
        ProductQuery query = new ProductQuery(ProductCategory.LUNCH, true);
        Product product = activeProduct();
        repository.products = List.of(product);

        List<Product> result = service.list(query);

        assertThat(result).containsExactly(product);
        assertThat(repository.lastQuery).isEqualTo(query);
        assertThatThrownBy(() -> result.add(product)).isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void getsAnActiveProductById() {
        Product product = activeProduct();
        repository.productById = Optional.of(product);

        assertThat(service.getById(PRODUCT_ID)).isSameAs(product);
        assertThat(repository.lastProductId).isEqualTo(PRODUCT_ID);
    }

    @Test
    void reportsWhenAnActiveProductDoesNotExist() {
        assertThatThrownBy(() -> service.getById(PRODUCT_ID))
                .isInstanceOfSatisfying(ProductNotFoundException.class,
                        exception -> assertThat(exception.productId()).isEqualTo(PRODUCT_ID));
    }

    @Test
    void createsAProductWithGeneratedIdentityAndInjectedTime() {
        CreateProductCommand command = new CreateProductCommand(
                "  Executive lunch  ",
                "  Main course  ",
                ProductCategory.LUNCH,
                12_000,
                true);

        Product result = service.create(command);

        assertThat(result.id()).isEqualTo(PRODUCT_ID);
        assertThat(result.name()).isEqualTo("Executive lunch");
        assertThat(result.description()).isEqualTo("Main course");
        assertThat(result.createdAt()).isEqualTo(CURRENT_TIME);
        assertThat(result.updatedAt()).isEqualTo(CURRENT_TIME);
        assertThat(repository.lastNormalizedName).isEqualTo("executive lunch");
        assertThat(repository.savedProduct).isSameAs(result);
    }

    @Test
    void rejectsAnActiveDuplicateWhenCreating() {
        CreateProductCommand command = new CreateProductCommand(
                "Executive lunch", "Main course", ProductCategory.LUNCH, 12_000, true);
        repository.duplicateOnCreate = true;

        assertThatThrownBy(() -> service.create(command))
                .isInstanceOfSatisfying(ProductAlreadyExistsException.class,
                        exception -> assertThat(exception.normalizedName()).isEqualTo("executive lunch"));
        assertThat(repository.savedProduct).isNull();
    }

    @Test
    void replacesMutableDataWithoutTreatingTheSameProductAsADuplicate() {
        repository.productById = Optional.of(activeProduct());
        ReplaceProductCommand command = new ReplaceProductCommand(
                "Vegetarian lunch", "Vegetarian main course", ProductCategory.LUNCH, 13_000, false);

        Product result = service.replace(PRODUCT_ID, command);

        assertThat(result.id()).isEqualTo(PRODUCT_ID);
        assertThat(result.name()).isEqualTo("Vegetarian lunch");
        assertThat(result.available()).isFalse();
        assertThat(result.createdAt()).isEqualTo(INITIAL_TIME);
        assertThat(result.updatedAt()).isEqualTo(CURRENT_TIME);
        assertThat(repository.lastNormalizedName).isEqualTo("vegetarian lunch");
        assertThat(repository.excludedProductId).isEqualTo(PRODUCT_ID);
    }

    @Test
    void rejectsAnotherActiveProductWithTheReplacementName() {
        repository.productById = Optional.of(activeProduct());
        repository.duplicateOnReplace = true;
        ReplaceProductCommand command = new ReplaceProductCommand(
                "Natural juice", "Fresh juice", ProductCategory.DRINK, 4_000, true);

        assertThatThrownBy(() -> service.replace(PRODUCT_ID, command))
                .isInstanceOf(ProductAlreadyExistsException.class);
        assertThat(repository.savedProduct).isNull();
    }

    @Test
    void updatesAvailabilityAndAuditTime() {
        repository.productById = Optional.of(activeProduct());

        Product result = service.updateAvailability(PRODUCT_ID, false);

        assertThat(result.available()).isFalse();
        assertThat(result.updatedAt()).isEqualTo(CURRENT_TIME);
        assertThat(repository.savedProduct).isSameAs(result);
    }

    @Test
    void retiresAProductLogically() {
        repository.productById = Optional.of(activeProduct());

        service.retire(PRODUCT_ID);

        assertThat(repository.savedProduct).satisfies(product -> {
            assertThat(product.retired()).isTrue();
            assertThat(product.available()).isFalse();
            assertThat(product.retiredAt()).isEqualTo(CURRENT_TIME);
            assertThat(product.updatedAt()).isEqualTo(CURRENT_TIME);
        });
    }

    private static Product activeProduct() {
        return Product.create(
                PRODUCT_ID,
                "Executive lunch",
                "Main course",
                ProductCategory.LUNCH,
                12_000,
                true,
                INITIAL_TIME);
    }

    private static final class FakeProductRepository implements ProductRepository {

        private List<Product> products = List.of();
        private Optional<Product> productById = Optional.empty();
        private boolean duplicateOnCreate;
        private boolean duplicateOnReplace;
        private ProductQuery lastQuery;
        private UUID lastProductId;
        private String lastNormalizedName;
        private UUID excludedProductId;
        private Product savedProduct;

        @Override
        public List<Product> findActive(ProductQuery query) {
            lastQuery = query;
            return products;
        }

        @Override
        public Optional<Product> findActiveById(UUID productId) {
            lastProductId = productId;
            return productById;
        }

        @Override
        public boolean existsActiveByNormalizedName(String normalizedName) {
            lastNormalizedName = normalizedName;
            return duplicateOnCreate;
        }

        @Override
        public boolean existsActiveByNormalizedNameAndIdNot(String normalizedName, UUID excludedId) {
            lastNormalizedName = normalizedName;
            excludedProductId = excludedId;
            return duplicateOnReplace;
        }

        @Override
        public Product save(Product product) {
            savedProduct = product;
            return product;
        }
    }
}
