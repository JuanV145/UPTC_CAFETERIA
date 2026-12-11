package com.cafeteria.menu.adapter.out.persistence;

import com.cafeteria.menu.domain.model.ProductCategory;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

interface SpringDataProductRepository extends JpaRepository<ProductJpaEntity, UUID> {

    @Query("""
            select product
            from ProductJpaEntity product
            where product.retired = false
              and (:category is null or product.category = :category)
              and (:available is null or product.available = :available)
            order by product.name asc, product.id asc
            """)
    List<ProductJpaEntity> findActive(
            @Param("category") ProductCategory category,
            @Param("available") Boolean available);

    Optional<ProductJpaEntity> findByIdAndRetiredFalse(UUID productId);

    boolean existsByNormalizedNameAndRetiredFalse(String normalizedName);

    boolean existsByNormalizedNameAndRetiredFalseAndIdNot(String normalizedName, UUID excludedProductId);
}
