package com.cafeteria.menu.adapter.in.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.cafeteria.menu.application.exception.ConcurrentProductModificationException;
import com.cafeteria.menu.application.exception.ProductAlreadyExistsException;
import com.cafeteria.menu.application.exception.ProductNotFoundException;
import com.cafeteria.menu.application.port.in.CreateProductCommand;
import com.cafeteria.menu.application.port.in.ProductQuery;
import com.cafeteria.menu.application.port.in.ProductUseCase;
import com.cafeteria.menu.application.port.in.ReplaceProductCommand;
import com.cafeteria.menu.domain.model.Product;
import com.cafeteria.menu.domain.model.ProductCategory;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class ProductControllerTest {

    private static final UUID PRODUCT_ID = UUID.fromString("94e4c10e-1332-48f9-b50f-d8eeae97d2e0");
    private static final UUID CORRELATION_ID = UUID.fromString("8af32b6c-760f-42d3-a120-9c386683ca2e");
    private static final Instant NOW = Instant.parse("2026-11-28T15:30:00Z");

    private RecordingProductUseCase useCase;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        useCase = new RecordingProductUseCase();
        mockMvc = MockMvcBuilders.standaloneSetup(new ProductController(useCase))
                .setControllerAdvice(new ProductRestExceptionHandler(Clock.fixed(NOW, ZoneOffset.UTC)))
                .addFilters(new CorrelationIdFilter())
                .build();
    }

    @Test
    void listsProductsWithFiltersAndCorrelationHeader() throws Exception {
        useCase.product = sampleProduct();

        mockMvc.perform(get("/api/v1/products")
                        .param("category", "LUNCH")
                        .param("isAvailable", "true")
                        .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID))
                .andExpect(status().isOk())
                .andExpect(header().string(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID.toString()))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$[0].id").value(PRODUCT_ID.toString()))
                .andExpect(jsonPath("$[0].category").value("LUNCH"))
                .andExpect(jsonPath("$[0].price").value(12_000))
                .andExpect(jsonPath("$[0].createdAt").value("2026-11-28T15:30:00Z"));

        assertThat(useCase.query).isEqualTo(new ProductQuery(ProductCategory.LUNCH, true));
    }

    @Test
    void createsAProductAndReturnsItsLocation() throws Exception {
        useCase.product = sampleProduct();

        mockMvc.perform(post("/api/v1/products")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID)
                        .content("""
                                {
                                  "name": "Executive lunch",
                                  "description": "Main course",
                                  "category": "LUNCH",
                                  "price": 12000,
                                  "isAvailable": true
                                }
                                """))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", "/api/v1/products/" + PRODUCT_ID))
                .andExpect(header().string(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID.toString()))
                .andExpect(jsonPath("$.id").value(PRODUCT_ID.toString()));

        assertThat(useCase.createCommand).isEqualTo(new CreateProductCommand(
                "Executive lunch", "Main course", ProductCategory.LUNCH, 12_000, true));
    }

    @Test
    void rejectsWhitespaceOnlyNamesWithTheContractErrorShape() throws Exception {
        mockMvc.perform(post("/api/v1/products")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID)
                        .content("""
                                {
                                  "name": "   ",
                                  "description": "Main course",
                                  "category": "LUNCH",
                                  "price": 12000,
                                  "isAvailable": true
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.timestamp").value("2026-11-28T15:30:00Z"))
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.path").value("/api/v1/products"))
                .andExpect(jsonPath("$.correlationId").value(CORRELATION_ID.toString()))
                .andExpect(jsonPath("$.details[0].field").value("name"));
    }

    @Test
    void returnsNotFoundForAnUnknownProduct() throws Exception {
        useCase.failure = new ProductNotFoundException(PRODUCT_ID);

        mockMvc.perform(get("/api/v1/products/{productId}", PRODUCT_ID)
                        .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID))
                .andExpect(status().isNotFound())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("PRODUCT_NOT_FOUND"))
                .andExpect(jsonPath("$.details").isEmpty());
    }

    @Test
    void returnsTheSpecificConflictCodeForDuplicateNames() throws Exception {
        useCase.failure = new ProductAlreadyExistsException("executive lunch");

        mockMvc.perform(post("/api/v1/products")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID)
                        .content("""
                                {
                                  "name": "Executive lunch",
                                  "description": "Main course",
                                  "category": "LUNCH",
                                  "price": 12000,
                                  "isAvailable": true
                                }
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PRODUCT_ALREADY_EXISTS"));
    }

    @Test
    void returnsTheSpecificConflictCodeForAStaleUpdate() throws Exception {
        useCase.failure = new ConcurrentProductModificationException(PRODUCT_ID, new RuntimeException("stale"));

        mockMvc.perform(put("/api/v1/products/{productId}", PRODUCT_ID)
                        .contentType(MediaType.APPLICATION_JSON)
                        .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID)
                        .content("""
                                {
                                  "name": "Vegetarian lunch",
                                  "description": "Vegetarian main course",
                                  "category": "LUNCH",
                                  "price": 13000,
                                  "isAvailable": true
                                }
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONCURRENT_MODIFICATION"));
    }

    @Test
    void rejectsUnsupportedRequestContentTypesWithoutReturningAServerError() throws Exception {
        mockMvc.perform(post("/api/v1/products")
                        .contentType(MediaType.TEXT_PLAIN)
                        .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID)
                        .content("not-json"))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("UNSUPPORTED_MEDIA_TYPE"));
    }

    @Test
    void reportsStandardUnsupportedMethodsAsMethodNotAllowed() throws Exception {
        mockMvc.perform(patch("/api/v1/products")
                        .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("METHOD_NOT_ALLOWED"));
    }

    @Test
    void retiresAProductWithoutAResponseBody() throws Exception {
        mockMvc.perform(delete("/api/v1/products/{productId}", PRODUCT_ID)
                        .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID))
                .andExpect(status().isNoContent())
                .andExpect(content().string(""));

        assertThat(useCase.retiredProductId).isEqualTo(PRODUCT_ID);
    }

    @Test
    void replacesAnInvalidCorrelationIdBeforeArgumentConversion() throws Exception {
        useCase.product = sampleProduct();

        String returnedCorrelationId = mockMvc.perform(get("/api/v1/products")
                        .header(CorrelationIdFilter.HEADER_NAME, "not-a-uuid"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getHeader(CorrelationIdFilter.HEADER_NAME);

        assertThat(returnedCorrelationId).isNotNull();
        assertThat(UUID.fromString(returnedCorrelationId)).isNotNull();
    }

    private static Product sampleProduct() {
        return Product.create(
                PRODUCT_ID,
                "Executive lunch",
                "Main course",
                ProductCategory.LUNCH,
                12_000,
                true,
                NOW);
    }

    private static final class RecordingProductUseCase implements ProductUseCase {

        private Product product;
        private RuntimeException failure;
        private ProductQuery query;
        private CreateProductCommand createCommand;
        private UUID retiredProductId;

        @Override
        public List<Product> list(ProductQuery productQuery) {
            throwIfConfigured();
            query = productQuery;
            return product == null ? List.of() : List.of(product);
        }

        @Override
        public Product getById(UUID productId) {
            throwIfConfigured();
            return product;
        }

        @Override
        public Product create(CreateProductCommand command) {
            throwIfConfigured();
            createCommand = command;
            return product;
        }

        @Override
        public Product replace(UUID productId, ReplaceProductCommand command) {
            throwIfConfigured();
            return product;
        }

        @Override
        public Product updateAvailability(UUID productId, boolean available) {
            throwIfConfigured();
            return product;
        }

        @Override
        public void retire(UUID productId) {
            throwIfConfigured();
            retiredProductId = productId;
        }

        private void throwIfConfigured() {
            if (failure != null) {
                throw failure;
            }
        }
    }
}
