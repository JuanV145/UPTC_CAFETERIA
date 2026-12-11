package com.cafeteria.menu.adapter.in.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.cafeteria.menu.adapter.in.web.ApiDocumentationController;
import com.cafeteria.menu.adapter.in.web.CorrelationIdFilter;
import com.cafeteria.menu.adapter.in.web.ProductController;
import com.cafeteria.menu.adapter.in.web.ProductRestExceptionHandler;
import com.cafeteria.menu.application.port.in.CreateProductCommand;
import com.cafeteria.menu.application.port.in.ProductQuery;
import com.cafeteria.menu.application.port.in.ProductUseCase;
import com.cafeteria.menu.application.port.in.ReplaceProductCommand;
import com.cafeteria.menu.configuration.JacksonConfiguration;
import com.cafeteria.menu.domain.model.Product;
import com.cafeteria.menu.domain.model.ProductCategory;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@WebMvcTest(
        controllers = {ProductController.class, ApiDocumentationController.class},
        properties = "menu.security.gateway-secret=integration-secret")
@Import({
        MenuSecurityConfiguration.class,
        JacksonConfiguration.class,
        CorrelationIdFilter.class,
        ProductRestExceptionHandler.class,
        MenuSecurityIntegrationTest.PublicHealthStubController.class,
        MenuSecurityIntegrationTest.TestBeans.class
})
class MenuSecurityIntegrationTest {

    private static final String SECRET = "integration-secret";
    private static final UUID USER_ID = UUID.fromString("57adca9e-8c5b-4df5-86c8-1d45dd5ee05e");
    private static final UUID PRODUCT_ID = UUID.fromString("94e4c10e-1332-48f9-b50f-d8eeae97d2e0");
    private static final UUID CORRELATION_ID = UUID.fromString("8af32b6c-760f-42d3-a120-9c386683ca2e");

    @Autowired
    private MockMvc mockMvc;

    @Test
    void rejectsRequestsWithoutTrustedGatewayCredentials() throws Exception {
        mockMvc.perform(get("/api/v1/products")
                        .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(header().string(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID.toString()))
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))
                .andExpect(jsonPath("$.correlationId").value(CORRELATION_ID.toString()))
                .andExpect(jsonPath("$.details").isEmpty());
    }

    @Test
    void rejectsAnIncorrectGatewaySecretWithoutEchoingIt() throws Exception {
        String body = mockMvc.perform(withIdentity(get("/api/v1/products"), "ADMIN", "wrong-secret"))
                .andExpect(status().isUnauthorized())
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(body).doesNotContain("wrong-secret").doesNotContain(SECRET);
    }

    @Test
    void rejectsAnIdentityWithAMissingUserId() throws Exception {
        mockMvc.perform(get("/api/v1/products")
                        .header(TrustedGatewayAuthenticationFilter.GATEWAY_SECRET_HEADER, SECRET)
                        .header(TrustedGatewayAuthenticationFilter.USER_ROLE_HEADER, "ADMIN"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void rejectsAnUnknownRole() throws Exception {
        mockMvc.perform(withIdentity(get("/api/v1/products"), "SUPER_ADMIN", SECRET))
                .andExpect(status().isUnauthorized());
    }

    @ParameterizedTest
    @ValueSource(strings = {"CUSTOMER", "CAFETERIA", "ADMIN", "SERVICE"})
    void permitsEveryTrustedRoleToReadTheCatalog(String role) throws Exception {
        mockMvc.perform(withIdentity(get("/api/v1/products"), role, SECRET))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isArray());

        mockMvc.perform(withIdentity(get("/api/v1/products/{productId}", PRODUCT_ID), role, SECRET))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(PRODUCT_ID.toString()));
    }

    @ParameterizedTest
    @ValueSource(strings = {"CUSTOMER", "CAFETERIA", "SERVICE"})
    void onlyAdminCanCreateProducts(String role) throws Exception {
        mockMvc.perform(withIdentity(post("/api/v1/products")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validCreateBody()), role, SECRET))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));
    }

    @Test
    void permitsAdminToCreateProducts() throws Exception {
        mockMvc.perform(withIdentity(post("/api/v1/products")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validCreateBody()), "ADMIN", SECRET))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", "/api/v1/products/" + PRODUCT_ID));
    }

    @Test
    void rejectsScalarCoercionForStringFields() throws Exception {
        mockMvc.perform(withIdentity(post("/api/v1/products")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": false,
                                  "description": "Main course",
                                  "category": "LUNCH",
                                  "price": 12000,
                                  "isAvailable": true
                                }
                                """), "ADMIN", SECRET))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));

        mockMvc.perform(withIdentity(post("/api/v1/products")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": "Executive lunch",
                                  "description": "Main course",
                                  "category": "LUNCH",
                                  "price": 12000,
                                  "isAvailable": 0
                                }
                                """), "ADMIN", SECRET))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"CAFETERIA", "ADMIN"})
    void permitsCafeteriaAndAdminToChangeAvailability(String role) throws Exception {
        mockMvc.perform(withIdentity(patch("/api/v1/products/{productId}/availability", PRODUCT_ID)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"isAvailable\":false}"), role, SECRET))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.isAvailable").value(true));
    }

    @Test
    void preventsServiceFromChangingAvailability() throws Exception {
        mockMvc.perform(withIdentity(patch("/api/v1/products/{productId}/availability", PRODUCT_ID)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"isAvailable\":false}"), "SERVICE", SECRET))
                .andExpect(status().isForbidden());
    }

    @Test
    void leavesHealthOutsideGatewayAuthentication() throws Exception {
        mockMvc.perform(get("/health"))
                .andExpect(status().isOk());
    }

    @Test
    void publishesTheCanonicalOpenApiContractWithoutGatewayCredentials() throws Exception {
        mockMvc.perform(get("/openapi.yaml"))
                .andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("openapi: 3.0.3")));
    }

    @Test
    void publishesSwaggerUiBackedByTheCanonicalContract() throws Exception {
        mockMvc.perform(get("/swagger-ui"))
                .andExpect(status().is3xxRedirection())
                .andExpect(header().string("Location", "/swagger-ui/index.html"));

        String page = mockMvc.perform(get("/swagger-ui/index.html"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_HTML))
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(page)
                .contains("url: \"/openapi.yaml\"")
                .contains("/webjars/swagger-ui/5.36.0/swagger-ui-bundle.js")
                .doesNotContain("petstore.swagger.io");

        mockMvc.perform(get("/webjars/swagger-ui/5.36.0/swagger-ui.css"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith("text/css"));
    }

    private static MockHttpServletRequestBuilder withIdentity(
            MockHttpServletRequestBuilder request,
            String role,
            String secret) {
        return request
                .header(TrustedGatewayAuthenticationFilter.GATEWAY_SECRET_HEADER, secret)
                .header(TrustedGatewayAuthenticationFilter.USER_ID_HEADER, USER_ID)
                .header(TrustedGatewayAuthenticationFilter.USER_ROLE_HEADER, role)
                .header(CorrelationIdFilter.HEADER_NAME, CORRELATION_ID);
    }

    private static String validCreateBody() {
        return """
                {
                  "name": "Executive lunch",
                  "description": "Main course",
                  "category": "LUNCH",
                  "price": 12000,
                  "isAvailable": true
                }
                """;
    }

    @RestController
    static class PublicHealthStubController {

        @GetMapping("/health")
        void health() {}
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class TestBeans {

        @Bean
        Clock clock() {
            return Clock.fixed(Instant.parse("2026-11-28T15:30:00Z"), ZoneOffset.UTC);
        }

        @Bean
        ProductUseCase productUseCase() {
            return new StubProductUseCase();
        }
    }

    private static final class StubProductUseCase implements ProductUseCase {

        @Override
        public List<Product> list(ProductQuery query) {
            return List.of(sampleProduct());
        }

        @Override
        public Product getById(UUID productId) {
            return sampleProduct();
        }

        @Override
        public Product create(CreateProductCommand command) {
            return sampleProduct();
        }

        @Override
        public Product replace(UUID productId, ReplaceProductCommand command) {
            return sampleProduct();
        }

        @Override
        public Product updateAvailability(UUID productId, boolean available) {
            return sampleProduct();
        }

        @Override
        public void retire(UUID productId) {}

        private static Product sampleProduct() {
            return Product.create(
                    PRODUCT_ID,
                    "Executive lunch",
                    "Main course",
                    ProductCategory.LUNCH,
                    12_000,
                    true,
                    Instant.parse("2026-11-28T15:30:00Z"));
        }
    }
}
