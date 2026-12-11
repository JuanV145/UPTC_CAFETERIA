package com.cafeteria.menu.domain.model;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cafeteria.menu.domain.exception.ProductNotActiveException;
import com.cafeteria.menu.domain.exception.ProductValidationException;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ProductTest {

    private static final UUID PRODUCT_ID = UUID.fromString("94e4c10e-1332-48f9-b50f-d8eeae97d2e0");
    private static final Instant CREATED_AT = Instant.parse("2026-11-18T14:00:00Z");

    @Test
    void createsAnActiveProductAndNormalizesItsText() {
        Product product = Product.create(
                PRODUCT_ID,
                "  Executive lunch  ",
                "  Main course with soup and a drink.  ",
                ProductCategory.LUNCH,
                12_000,
                true,
                CREATED_AT);

        assertThat(product.id()).isEqualTo(PRODUCT_ID);
        assertThat(product.name()).isEqualTo("Executive lunch");
        assertThat(product.description()).isEqualTo("Main course with soup and a drink.");
        assertThat(product.category()).isEqualTo(ProductCategory.LUNCH);
        assertThat(product.price()).isEqualTo(12_000);
        assertThat(product.available()).isTrue();
        assertThat(product.retired()).isFalse();
        assertThat(product.createdAt()).isEqualTo(CREATED_AT);
        assertThat(product.updatedAt()).isEqualTo(CREATED_AT);
        assertThat(product.retiredAt()).isNull();
        assertThat(product.version()).isZero();
    }

    @Test
    void acceptsAFreeProductBecauseTheContractAllowsZero() {
        Product product = newProduct("Courtesy water", 0);

        assertThat(product.price()).isZero();
    }

    @Test
    void rejectsBlankText() {
        assertThatThrownBy(() -> Product.create(
                        PRODUCT_ID,
                        "  \t ",
                        "Description",
                        ProductCategory.DRINK,
                        4_000,
                        true,
                        CREATED_AT))
                .isInstanceOf(ProductValidationException.class)
                .extracting(exception -> ((ProductValidationException) exception).field())
                .isEqualTo("name");
    }

    @Test
    void rejectsTextLongerThanTheContractLimitAfterTrimming() {
        String oversizedName = "x".repeat(Product.MAX_NAME_LENGTH + 1);

        assertThatThrownBy(() -> Product.create(
                        PRODUCT_ID,
                        oversizedName,
                        "Description",
                        ProductCategory.SNACK,
                        1_000,
                        true,
                        CREATED_AT))
                .isInstanceOf(ProductValidationException.class)
                .hasMessage("Name must not exceed 120 characters.");
    }

    @Test
    void rejectsNullCharactersBeforeReachingPostgresql() {
        assertThatThrownBy(() -> newProduct("Invalid\0product", 1_000))
                .isInstanceOf(ProductValidationException.class)
                .hasMessage("Name must not contain null characters.");
    }

    @Test
    void rejectsNegativePrices() {
        assertThatThrownBy(() -> newProduct("Invalid product", -1))
                .isInstanceOf(ProductValidationException.class)
                .hasMessage("Price must be greater than or equal to zero.");
    }

    @Test
    void replacesAllMutableDataWhilePreservingIdentityAndCreationAudit() {
        Instant replacementTime = CREATED_AT.plusSeconds(300);
        Product original = newProduct("Executive lunch", 12_000);

        Product replaced = original.replace(
                " Vegetarian lunch ",
                " Vegetarian main course ",
                ProductCategory.LUNCH,
                13_000,
                false,
                replacementTime);

        assertThat(replaced.id()).isEqualTo(original.id());
        assertThat(replaced.createdAt()).isEqualTo(original.createdAt());
        assertThat(replaced.version()).isEqualTo(original.version());
        assertThat(replaced.name()).isEqualTo("Vegetarian lunch");
        assertThat(replaced.description()).isEqualTo("Vegetarian main course");
        assertThat(replaced.price()).isEqualTo(13_000);
        assertThat(replaced.available()).isFalse();
        assertThat(replaced.updatedAt()).isEqualTo(replacementTime);
    }

    @Test
    void changesAvailabilityAndUpdateTimestamp() {
        Instant changeTime = CREATED_AT.plusSeconds(60);

        Product changed = newProduct("Natural juice", 4_000).changeAvailability(false, changeTime);

        assertThat(changed.available()).isFalse();
        assertThat(changed.updatedAt()).isEqualTo(changeTime);
        assertThat(changed.retired()).isFalse();
    }

    @Test
    void retirementIsLogicalIrreversibleAndMakesTheProductUnavailable() {
        Instant retirementTime = CREATED_AT.plusSeconds(600);

        Product retired = newProduct("Natural juice", 4_000).retire(retirementTime);

        assertThat(retired.retired()).isTrue();
        assertThat(retired.available()).isFalse();
        assertThat(retired.retiredAt()).isEqualTo(retirementTime);
        assertThat(retired.updatedAt()).isEqualTo(retirementTime);
        assertThatThrownBy(() -> retired.changeAvailability(true, retirementTime.plusSeconds(1)))
                .isInstanceOf(ProductNotActiveException.class)
                .extracting(exception -> ((ProductNotActiveException) exception).productId())
                .isEqualTo(PRODUCT_ID);
        assertThatThrownBy(() -> retired.retire(retirementTime.plusSeconds(1)))
                .isInstanceOf(ProductNotActiveException.class);
    }

    @Test
    void reconstitutionRejectsAnInconsistentRetirementState() {
        assertThatThrownBy(() -> Product.reconstitute(
                        PRODUCT_ID,
                        "Natural juice",
                        "Seasonal fruit juice",
                        ProductCategory.DRINK,
                        4_000,
                        true,
                        true,
                        CREATED_AT,
                        CREATED_AT.plusSeconds(60),
                        CREATED_AT.plusSeconds(60),
                        2))
                .isInstanceOf(ProductValidationException.class)
                .hasMessage("A retired product cannot be available.");
    }

    @Test
    void providesTheNormalizedNameUsedByTheUniquenessRule() {
        Product product = newProduct("JUGO Natural", 4_000);

        assertThat(product.normalizedName()).isEqualTo("jugo natural");
    }

    private static Product newProduct(String name, long price) {
        return Product.create(
                PRODUCT_ID,
                name,
                "Seasonal product",
                ProductCategory.DRINK,
                price,
                true,
                CREATED_AT);
    }
}
