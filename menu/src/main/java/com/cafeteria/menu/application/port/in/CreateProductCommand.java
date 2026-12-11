package com.cafeteria.menu.application.port.in;

import com.cafeteria.menu.domain.model.ProductCategory;

public record CreateProductCommand(
        String name,
        String description,
        ProductCategory category,
        long price,
        boolean available) {}
