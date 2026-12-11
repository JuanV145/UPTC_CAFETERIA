package com.cafeteria.menu.adapter.in.web;

import com.cafeteria.menu.application.port.in.ProductUseCase;
import com.cafeteria.menu.generated.api.ProductsApi;
import com.cafeteria.menu.generated.model.CreateProductRequest;
import com.cafeteria.menu.generated.model.Product;
import com.cafeteria.menu.generated.model.ProductCategory;
import com.cafeteria.menu.generated.model.ReplaceProductRequest;
import com.cafeteria.menu.generated.model.UpdateAvailabilityRequest;
import java.net.URI;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class ProductController implements ProductsApi {

    private final ProductUseCase useCase;
    private final ProductRestMapper mapper = new ProductRestMapper();

    public ProductController(ProductUseCase useCase) {
        this.useCase = useCase;
    }

    @Override
    public ResponseEntity<Product> createProduct(
            CreateProductRequest createProductRequest,
            String xCorrelationID) {
        Product response = mapper.toResponse(useCase.create(mapper.toCommand(createProductRequest)));
        URI location = URI.create("/api/v1/products/" + response.getId());
        return ResponseEntity.created(location).body(response);
    }

    @Override
    public ResponseEntity<Product> getProductById(UUID productId, String xCorrelationID) {
        return ResponseEntity.ok(mapper.toResponse(useCase.getById(productId)));
    }

    @Override
    public ResponseEntity<List<Product>> listProducts(
            String xCorrelationID,
            ProductCategory category,
            Boolean isAvailable) {
        List<Product> response = useCase.list(mapper.toQuery(category, isAvailable)).stream()
                .map(mapper::toResponse)
                .toList();
        return ResponseEntity.ok(response);
    }

    @Override
    public ResponseEntity<Product> replaceProduct(
            UUID productId,
            ReplaceProductRequest replaceProductRequest,
            String xCorrelationID) {
        return ResponseEntity.ok(mapper.toResponse(
                useCase.replace(productId, mapper.toCommand(replaceProductRequest))));
    }

    @Override
    public ResponseEntity<Void> retireProduct(UUID productId, String xCorrelationID) {
        useCase.retire(productId);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Product> updateProductAvailability(
            UUID productId,
            UpdateAvailabilityRequest updateAvailabilityRequest,
            String xCorrelationID) {
        return ResponseEntity.ok(mapper.toResponse(
                useCase.updateAvailability(productId, updateAvailabilityRequest.getIsAvailable())));
    }
}
