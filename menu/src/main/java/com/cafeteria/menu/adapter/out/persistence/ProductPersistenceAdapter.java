package com.cafeteria.menu.adapter.out.persistence;

import com.cafeteria.menu.application.exception.ConcurrentProductModificationException;
import com.cafeteria.menu.application.exception.ProductAlreadyExistsException;
import com.cafeteria.menu.application.port.in.ProductQuery;
import com.cafeteria.menu.application.port.out.ProductRepository;
import com.cafeteria.menu.domain.model.Product;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.hibernate.exception.ConstraintViolationException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Repository;

@Repository
public class ProductPersistenceAdapter implements ProductRepository {

    static final String ACTIVE_NAME_CONSTRAINT = "ux_products_active_normalized_name";

    private final SpringDataProductRepository repository;
    private final ProductPersistenceMapper mapper = new ProductPersistenceMapper();

    ProductPersistenceAdapter(SpringDataProductRepository repository) {
        this.repository = repository;
    }

    @Override
    public List<Product> findActive(ProductQuery query) {
        return repository.findActive(query.category(), query.available()).stream()
                .map(mapper::toDomain)
                .toList();
    }

    @Override
    public Optional<Product> findActiveById(UUID productId) {
        return repository.findByIdAndRetiredFalse(productId).map(mapper::toDomain);
    }

    @Override
    public boolean existsActiveByNormalizedName(String normalizedName) {
        return repository.existsByNormalizedNameAndRetiredFalse(normalizedName);
    }

    @Override
    public boolean existsActiveByNormalizedNameAndIdNot(String normalizedName, UUID excludedProductId) {
        return repository.existsByNormalizedNameAndRetiredFalseAndIdNot(normalizedName, excludedProductId);
    }

    @Override
    public Product save(Product product) {
        try {
            ProductJpaEntity saved = repository.saveAndFlush(mapper.toEntity(product));
            return mapper.toDomain(saved);
        } catch (OptimisticLockingFailureException exception) {
            throw new ConcurrentProductModificationException(product.id(), exception);
        } catch (DataIntegrityViolationException exception) {
            if (isActiveNameConflict(exception)) {
                throw new ProductAlreadyExistsException(product.normalizedName());
            }
            throw exception;
        }
    }

    private static boolean isActiveNameConflict(Throwable exception) {
        for (Throwable cause = exception; cause != null; cause = cause.getCause()) {
            if (cause instanceof ConstraintViolationException constraintViolation
                    && ACTIVE_NAME_CONSTRAINT.equals(constraintViolation.getConstraintName())) {
                return true;
            }
            if (cause.getMessage() != null && cause.getMessage().contains(ACTIVE_NAME_CONSTRAINT)) {
                return true;
            }
        }
        return false;
    }
}
