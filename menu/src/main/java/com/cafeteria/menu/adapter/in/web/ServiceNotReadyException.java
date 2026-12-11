package com.cafeteria.menu.adapter.in.web;

final class ServiceNotReadyException extends RuntimeException {

    ServiceNotReadyException() {
        super("The Menu Service is not ready.");
    }
}
