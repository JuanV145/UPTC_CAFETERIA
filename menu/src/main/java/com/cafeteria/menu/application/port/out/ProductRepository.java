package com.cafeteria.menu.application.port.out;

import com.cafeteria.menu.application.port.in.ProductQuery;
import com.cafeteria.menu.domain.model.Product;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface ProductRepository {

    List<Product> findActive(ProductQuery query);

    Optional<Product> findActiveById(UUID productId);

    boolean existsActiveByNormalizedName(String normalizedName);

    boolean existsActiveByNormalizedNameAndIdNot(String normalizedName, UUID excludedProductId);

    Product save(Product product);
}
