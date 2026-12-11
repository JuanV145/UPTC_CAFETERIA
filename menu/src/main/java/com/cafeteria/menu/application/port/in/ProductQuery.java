package com.cafeteria.menu.application.port.in;

import com.cafeteria.menu.domain.model.ProductCategory;

public record ProductQuery(ProductCategory category, Boolean available) {

    public static ProductQuery all() {
        return new ProductQuery(null, null);
    }
}
