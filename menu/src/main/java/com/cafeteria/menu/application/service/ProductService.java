package com.cafeteria.menu.application.service;

import com.cafeteria.menu.application.exception.ProductAlreadyExistsException;
import com.cafeteria.menu.application.exception.ProductNotFoundException;
import com.cafeteria.menu.application.port.in.CreateProductCommand;
import com.cafeteria.menu.application.port.in.ProductQuery;
import com.cafeteria.menu.application.port.in.ProductUseCase;
import com.cafeteria.menu.application.port.in.ReplaceProductCommand;
import com.cafeteria.menu.application.port.out.ProductIdGenerator;
import com.cafeteria.menu.application.port.out.ProductRepository;
import com.cafeteria.menu.domain.model.Product;
import java.time.Clock;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

public final class ProductService implements ProductUseCase {

    private final ProductRepository repository;
    private final ProductIdGenerator idGenerator;
    private final Clock clock;

    public ProductService(ProductRepository repository, ProductIdGenerator idGenerator, Clock clock) {
        this.repository = Objects.requireNonNull(repository, "repository is required");
        this.idGenerator = Objects.requireNonNull(idGenerator, "idGenerator is required");
        this.clock = Objects.requireNonNull(clock, "clock is required");
    }

    @Override
    public List<Product> list(ProductQuery query) {
        return List.copyOf(repository.findActive(Objects.requireNonNull(query, "query is required")));
    }

    @Override
    public Product getById(UUID productId) {
        return findActive(productId);
    }

    @Override
    public Product create(CreateProductCommand command) {
        Objects.requireNonNull(command, "command is required");
        Product product = Product.create(
                idGenerator.nextId(),
                command.name(),
                command.description(),
                command.category(),
                command.price(),
                command.available(),
                clock.instant());

        if (repository.existsActiveByNormalizedName(product.normalizedName())) {
            throw new ProductAlreadyExistsException(product.normalizedName());
        }
        return repository.save(product);
    }

    @Override
    public Product replace(UUID productId, ReplaceProductCommand command) {
        Objects.requireNonNull(command, "command is required");
        Product current = findActive(productId);
        Product replacement = current.replace(
                command.name(),
                command.description(),
                command.category(),
                command.price(),
                command.available(),
                clock.instant());

        if (repository.existsActiveByNormalizedNameAndIdNot(replacement.normalizedName(), current.id())) {
            throw new ProductAlreadyExistsException(replacement.normalizedName());
        }
        return repository.save(replacement);
    }

    @Override
    public Product updateAvailability(UUID productId, boolean available) {
        Product product = findActive(productId).changeAvailability(available, clock.instant());
        return repository.save(product);
    }

    @Override
    public void retire(UUID productId) {
        Product product = findActive(productId).retire(clock.instant());
        repository.save(product);
    }

    private Product findActive(UUID productId) {
        Objects.requireNonNull(productId, "productId is required");
        return repository.findActiveById(productId).orElseThrow(() -> new ProductNotFoundException(productId));
    }
}
