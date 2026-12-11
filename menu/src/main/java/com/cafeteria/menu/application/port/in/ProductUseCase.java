package com.cafeteria.menu.application.port.in;

import com.cafeteria.menu.domain.model.Product;
import java.util.List;
import java.util.UUID;

public interface ProductUseCase {

    List<Product> list(ProductQuery query);

    Product getById(UUID productId);

    Product create(CreateProductCommand command);

    Product replace(UUID productId, ReplaceProductCommand command);

    Product updateAvailability(UUID productId, boolean available);

    void retire(UUID productId);
}
