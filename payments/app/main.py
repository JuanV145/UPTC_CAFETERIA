"""Payments Service entry point."""
import logging
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

import yaml
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from sqlalchemy import text
from starlette.exceptions import HTTPException as StarletteHTTPException

from app import database, security
from app.config import settings
from app.database import Base
from app.errors import (
    ApiError,
    api_error_handler,
    error_response,
    http_exception_handler,
    unhandled_error_handler,
    validation_error_handler,
)
from app.logging_config import (
    configure_logging,
    correlation_id_var,
    request_method_var,
    request_path_var,
)
from app.routes import router

configure_logging(settings.log_level)
log = logging.getLogger("app.main")

CONTRACT_PATH = Path(__file__).resolve().parent.parent / ".docs" / "openapi.yaml"


def init_database() -> None:
    Base.metadata.create_all(bind=database.engine)


def wait_for_database() -> None:
    attempts = max(1, settings.db_connect_attempts)
    for attempt in range(1, attempts + 1):
        try:
            init_database()
            return
        except Exception as exc:
            if attempt == attempts:
                log.critical("Database unavailable after %s attempts; shutting down", attempts)
                raise SystemExit(1) from exc
            delay = min(
                settings.db_retry_max_seconds,
                settings.db_retry_initial_seconds * (2 ** (attempt - 1)),
            )
            log.warning(
                "Database not ready (attempt %s/%s); retrying in %.2fs: %s",
                attempt,
                attempts,
                delay,
                exc,
            )
            time.sleep(delay)


def log_configuration() -> None:
    """Startup log: never log GATEWAY_SHARED_SECRET or database credentials."""
    log.info(
        "Payments Service started on port %s (initialBalance=%s)",
        settings.port,
        settings.initial_wallet_balance,
    )
    if not security.settings.gateway_shared_secret:
        log.error("GATEWAY_SHARED_SECRET is empty: every /api/v1 request will be rejected with 401")


@asynccontextmanager
async def lifespan(_: FastAPI):
    wait_for_database()
    log_configuration()
    yield


app = FastAPI(
    title="University Cafeteria Payments Service API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_exception_handler(ApiError, api_error_handler)
app.add_exception_handler(RequestValidationError, validation_error_handler)
app.add_exception_handler(StarletteHTTPException, http_exception_handler)
app.add_exception_handler(Exception, unhandled_error_handler)


# Registered first (inner): enforces fail-closed gateway authentication on all /api/v1/* routes.
@app.middleware("http")
async def gateway_auth_middleware(request: Request, call_next):
    path = request.url.path
    if path == "/api/v1" or path.startswith("/api/v1/"):
        try:
            user = security.authenticate_gateway_headers(
                request.headers.get("X-Gateway-Secret"),
                request.headers.get("X-User-ID"),
                request.headers.get("X-User-Role"),
            )
            request.state.current_user = user
        except ApiError as exc:
            return error_response(exc.status, exc.code, exc.message, path, exc.details)
    return await call_next(request)


# Registered last (outermost): guarantees correlation ID and structured JSON logs on every response.
@app.middleware("http")
async def correlation_id_middleware(request: Request, call_next):
    raw_cid = request.headers.get("X-Correlation-ID", "").strip()
    correlation_id = raw_cid if security.UUID_PATTERN.fullmatch(raw_cid) else str(uuid.uuid4())
    cid_token = correlation_id_var.set(correlation_id)
    method_token = request_method_var.set(request.method)
    path_token = request_path_var.set(request.url.path)
    started = time.perf_counter()
    try:
        try:
            response = await call_next(request)
        except Exception as exc:
            response = await unhandled_error_handler(request, exc)

        response.headers["X-Correlation-ID"] = correlation_id
        elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
        status = response.status_code
        level = logging.ERROR if status >= 500 else (logging.WARNING if status >= 400 else logging.INFO)
        log.log(
            level,
            "%s %s -> %s",
            request.method,
            request.url.path,
            status,
            extra={
                "http_method": request.method,
                "http_path": request.url.path,
                "http_status": status,
                "latency_ms": elapsed_ms,
            },
        )
        return response
    finally:
        correlation_id_var.reset(cid_token)
        request_method_var.reset(method_token)
        request_path_var.reset(path_token)


@app.get("/health", tags=["Health"])
def health(request: Request):
    try:
        with database.engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except Exception as exc:
        log.error("Health check failed: %s", exc)
        return error_response(503, "SERVICE_NOT_READY", "The Payments Service is not ready.", request.url.path)
    return JSONResponse(
        {
            "status": "UP",
            "service": settings.service_name,
            "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
    )


@app.get("/openapi.yaml", include_in_schema=False)
def openapi_yaml() -> Response:
    return Response(content=CONTRACT_PATH.read_text(encoding="utf-8"), media_type="application/yaml")


app.include_router(router)


def contract_openapi() -> dict:
    if app.openapi_schema is None:
        with CONTRACT_PATH.open(encoding="utf-8") as fh:
            app.openapi_schema = yaml.safe_load(fh)
    return app.openapi_schema


app.openapi = contract_openapi
