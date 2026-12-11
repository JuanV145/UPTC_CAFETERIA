"""Notifications Service FastAPI application entry point."""
import logging
import re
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

from app import database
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
from app.logging_config import configure_logging, correlation_id_var
from app.routes import router
from app.security import authenticate_gateway_headers

configure_logging(settings.log_level)
log = logging.getLogger("app.main")

CONTRACT_PATH = Path(__file__).resolve().parent.parent / ".docs" / "openapi.yaml"
CORRELATION_ID_PATTERN = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

DATABASE_ATTEMPTS = settings.db_init_max_attempts
DATABASE_BASE_DELAY_SECONDS = settings.db_init_base_delay_seconds
DATABASE_MAX_DELAY_SECONDS = settings.db_init_max_delay_seconds


def startup_backoff_delay(attempt: int) -> float:
    """Compute bounded exponential backoff delay in seconds for retry attempt (1-based)."""
    return min(DATABASE_BASE_DELAY_SECONDS * (2 ** (attempt - 1)), DATABASE_MAX_DELAY_SECONDS)


def init_database() -> None:
    """Create schema tables if needed and confirm database connectivity."""
    Base.metadata.create_all(bind=database.engine)
    with database.engine.connect() as connection:
        connection.execute(text("SELECT 1"))


def log_configuration() -> None:
    """Emit startup configuration summary without exposing secrets."""
    log.info(
        "Notifications Service started on port %s",
        settings.port,
    )
    if not settings.gateway_shared_secret:
        log.error("GATEWAY_SHARED_SECRET is empty: every /api/v1 request will be rejected with 401")


@asynccontextmanager
async def lifespan(_: FastAPI):
    for attempt in range(1, DATABASE_ATTEMPTS + 1):
        try:
            init_database()
            break
        except Exception as exc:  # database container may still be starting
            if attempt == DATABASE_ATTEMPTS:
                log.critical(
                    "Database not ready after %s attempts; exiting for container restart: %s",
                    DATABASE_ATTEMPTS,
                    exc,
                )
                raise SystemExit(1) from exc
            delay = startup_backoff_delay(attempt)
            log.warning(
                "Database not ready (attempt %s/%s); retrying in %.2fs: %s",
                attempt,
                DATABASE_ATTEMPTS,
                delay,
                exc,
            )
            time.sleep(delay)
    log_configuration()
    yield


app = FastAPI(
    title="University Cafeteria Notifications Service API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_exception_handler(ApiError, api_error_handler)
app.add_exception_handler(RequestValidationError, validation_error_handler)
app.add_exception_handler(StarletteHTTPException, http_exception_handler)
app.add_exception_handler(Exception, unhandled_error_handler)


def _is_protected_api_path(path: str) -> bool:
    return path == "/api/v1" or path.startswith("/api/v1/")


@app.middleware("http")
async def correlation_and_gateway_middleware(request: Request, call_next):
    incoming_cid = request.headers.get("X-Correlation-ID", "").strip()
    correlation_id = incoming_cid if CORRELATION_ID_PATTERN.fullmatch(incoming_cid) else str(uuid.uuid4())
    token = correlation_id_var.set(correlation_id)
    started = time.perf_counter()
    try:
        if _is_protected_api_path(request.url.path):
            try:
                request.state.current_user = authenticate_gateway_headers(
                    request.headers.get("X-Gateway-Secret"),
                    request.headers.get("X-User-ID"),
                    request.headers.get("X-User-Role"),
                )
            except ApiError as exc:
                response = await api_error_handler(request, exc)
            else:
                try:
                    response = await call_next(request)
                except Exception as exc:
                    response = await unhandled_error_handler(request, exc)
        else:
            try:
                response = await call_next(request)
            except Exception as exc:
                response = await unhandled_error_handler(request, exc)

        response.headers["X-Correlation-ID"] = correlation_id
        elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
        level = logging.ERROR if response.status_code >= 500 else (
            logging.WARNING if response.status_code >= 400 else logging.INFO
        )
        log.log(
            level,
            "%s %s -> %s",
            request.method,
            request.url.path,
            response.status_code,
            extra={
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "latencyMs": elapsed_ms,
            },
        )
        return response
    finally:
        correlation_id_var.reset(token)


@app.get("/health", tags=["Health"])
def health(request: Request):
    """Execute a live SELECT 1 against PostgreSQL and report readiness."""
    try:
        with database.engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except Exception as exc:
        log.error("Health check failed: %s", exc)
        return error_response(
            503,
            "SERVICE_NOT_READY",
            "The Notifications Service is not ready.",
            request.url.path,
        )
    return JSONResponse(
        {
            "status": "UP",
            "service": settings.service_name,
            "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
    )


@app.get("/openapi.yaml", include_in_schema=False)
def openapi_yaml() -> Response:
    """Serve the contract-first OpenAPI specification as YAML."""
    return Response(content=CONTRACT_PATH.read_text(encoding="utf-8"), media_type="application/yaml")


app.include_router(router)


# Contract first: Swagger UI (/docs) and ReDoc (/redoc) reflect .docs/openapi.yaml.
def contract_openapi() -> dict:
    if app.openapi_schema is None:
        with CONTRACT_PATH.open(encoding="utf-8") as fh:
            app.openapi_schema = yaml.safe_load(fh)
    return app.openapi_schema


app.openapi = contract_openapi
