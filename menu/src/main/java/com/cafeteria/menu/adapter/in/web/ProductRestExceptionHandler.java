package com.cafeteria.menu.adapter.in.web;

import com.cafeteria.menu.application.exception.ConcurrentProductModificationException;
import com.cafeteria.menu.application.exception.ProductAlreadyExistsException;
import com.cafeteria.menu.application.exception.ProductNotFoundException;
import com.cafeteria.menu.domain.exception.ProductNotActiveException;
import com.cafeteria.menu.domain.exception.ProductValidationException;
import com.cafeteria.menu.generated.model.ErrorDetail;
import com.cafeteria.menu.generated.model.ErrorResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolationException;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.apache.tomcat.util.http.InvalidParameterException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

@RestControllerAdvice
public class ProductRestExceptionHandler {

    private static final Logger LOGGER = LoggerFactory.getLogger(ProductRestExceptionHandler.class);

    private final Clock clock;

    public ProductRestExceptionHandler(Clock clock) {
        this.clock = clock;
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    ResponseEntity<ErrorResponse> handleBodyValidation(
            MethodArgumentNotValidException exception,
            HttpServletRequest request) {
        List<ErrorDetail> details = exception.getBindingResult().getFieldErrors().stream()
                .map(error -> new ErrorDetail(error.getField(), error.getDefaultMessage()))
                .toList();
        return error(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                "One or more request fields are invalid.", details, request);
    }

    @ExceptionHandler(ProductValidationException.class)
    ResponseEntity<ErrorResponse> handleDomainValidation(
            ProductValidationException exception,
            HttpServletRequest request) {
        return error(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                "One or more request fields are invalid.",
                List.of(new ErrorDetail(exception.field(), exception.getMessage())), request);
    }

    @ExceptionHandler({
            HandlerMethodValidationException.class,
            ConstraintViolationException.class,
            MethodArgumentTypeMismatchException.class,
            HttpMessageNotReadableException.class,
            MultipartException.class,
            InvalidParameterException.class,
            IllegalArgumentException.class
    })
    ResponseEntity<ErrorResponse> handleMalformedRequest(Exception exception, HttpServletRequest request) {
        return error(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                "The request is malformed or contains invalid values.", List.of(), request);
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    ResponseEntity<ErrorResponse> handleUnsupportedMediaType(
            HttpMediaTypeNotSupportedException exception,
            HttpServletRequest request) {
        return error(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "UNSUPPORTED_MEDIA_TYPE",
                "The request content type is not supported.", List.of(), request);
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    ResponseEntity<ErrorResponse> handleMethodNotAllowed(
            HttpRequestMethodNotSupportedException exception,
            HttpServletRequest request) {
        return error(HttpStatus.METHOD_NOT_ALLOWED, "METHOD_NOT_ALLOWED",
                "The request method is not supported for this route.", List.of(), request);
    }

    @ExceptionHandler({ProductNotFoundException.class, ProductNotActiveException.class})
    ResponseEntity<ErrorResponse> handleProductNotFound(RuntimeException exception, HttpServletRequest request) {
        return error(HttpStatus.NOT_FOUND, "PRODUCT_NOT_FOUND",
                "The requested product does not exist.", List.of(), request);
    }

    @ExceptionHandler(ProductAlreadyExistsException.class)
    ResponseEntity<ErrorResponse> handleProductAlreadyExists(
            ProductAlreadyExistsException exception,
            HttpServletRequest request) {
        return error(HttpStatus.CONFLICT, "PRODUCT_ALREADY_EXISTS",
                "An active product with the same name already exists.", List.of(), request);
    }

    @ExceptionHandler(ConcurrentProductModificationException.class)
    ResponseEntity<ErrorResponse> handleConcurrentModification(
            ConcurrentProductModificationException exception,
            HttpServletRequest request) {
        return error(HttpStatus.CONFLICT, "CONCURRENT_MODIFICATION",
                "The product was modified by another request. Retry with its current state.", List.of(), request);
    }

    @ExceptionHandler(ServiceNotReadyException.class)
    ResponseEntity<ErrorResponse> handleServiceNotReady(
            ServiceNotReadyException exception,
            HttpServletRequest request) {
        return error(HttpStatus.SERVICE_UNAVAILABLE, "SERVICE_NOT_READY",
                "The Menu Service is not ready.", List.of(), request);
    }

    @ExceptionHandler(NoResourceFoundException.class)
    ResponseEntity<ErrorResponse> handleRouteNotFound(
            NoResourceFoundException exception,
            HttpServletRequest request) {
        return error(HttpStatus.NOT_FOUND, "ROUTE_NOT_FOUND",
                "The requested route does not exist.", List.of(), request);
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<ErrorResponse> handleUnexpected(Exception exception, HttpServletRequest request) {
        UUID correlationId = correlationId(request);
        LOGGER.error("Unexpected request failure correlation_id={}", correlationId, exception);
        return error(HttpStatus.INTERNAL_SERVER_ERROR, "INTERNAL_ERROR",
                "An unexpected error occurred.", List.of(), request);
    }

    private ResponseEntity<ErrorResponse> error(
            HttpStatus status,
            String code,
            String message,
            List<ErrorDetail> details,
            HttpServletRequest request) {
        ErrorResponse response = new ErrorResponse(
                OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC),
                status.value(),
                status.getReasonPhrase(),
                code,
                message,
                request.getRequestURI(),
                correlationId(request),
                details);
        return ResponseEntity.status(status)
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(response);
    }

    private static UUID correlationId(HttpServletRequest request) {
        Object value = request.getAttribute(CorrelationIdFilter.REQUEST_ATTRIBUTE);
        return value instanceof UUID id ? id : UUID.randomUUID();
    }
}
