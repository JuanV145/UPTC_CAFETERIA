package com.cafeteria.menu.configuration;

import com.cafeteria.menu.application.port.in.ProductUseCase;
import com.cafeteria.menu.application.port.out.ProductIdGenerator;
import com.cafeteria.menu.application.port.out.ProductRepository;
import com.cafeteria.menu.application.service.ProductService;
import java.time.Clock;
import java.util.UUID;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
public class ApplicationBeanConfiguration {

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    ProductIdGenerator productIdGenerator() {
        return UUID::randomUUID;
    }

    @Bean
    ProductUseCase productUseCase(ProductRepository repository, ProductIdGenerator idGenerator, Clock clock) {
        return new ProductService(repository, idGenerator, clock);
    }
}
