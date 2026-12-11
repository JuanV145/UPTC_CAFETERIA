"""Orders Service entry point."""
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
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app import database
from app.config import settings
from app.database import Base
from app.errors import (
    ApiError,
    api_error_handler,
    error_response,
    unhandled_error_handler,
    validation_error_handler,
)
from app.http_client import close_http_client
from app.logging_config import configure_logging, correlation_id_var
from app.routes import router
from app.seed import seed
from app.service_token import reset_service_token_provider

configure_logging(settings.log_level)
log = logging.getLogger("app.main")

CONTRACT_PATH = Path(__file__).resolve().parent.parent / ".docs" / "openapi.yaml"
DATABASE_ATTEMPTS = 30
DATABASE_RETRY_SECONDS = 2
CORRELATION_ID_PATTERN = re.compile(r"[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")


def init_database() -> None:
    Base.metadata.create_all(bind=database.engine)
    if settings.seed_data:
        with database.SessionLocal() as session:
            seed(session)


def log_configuration() -> None:
    """Startup log: URLs and the client id only, never the secrets."""
    log.info(
        "Orders Service started on port %s (gateway=%s, menu=%s, payments=%s, notifications=%s, "
        "keycloakToken=%s, serviceClientId=%s)",
        settings.port, settings.api_gateway_url, settings.menu_service_url, settings.payments_service_url,
        settings.notifications_service_url, settings.keycloak_token_url, settings.service_client_id,
    )
    if not settings.gateway_shared_secret:
        log.error("GATEWAY_SHARED_SECRET is empty: every /api/v1 request will be rejected with 401")
    if not settings.service_client_secret:
        log.warning("SERVICE_CLIENT_SECRET is empty: calls to Menu, Payments and Notifications will fail")


@asynccontextmanager
async def lifespan(_: FastAPI):
    for attempt in range(1, DATABASE_ATTEMPTS + 1):
        try:
            init_database()
            break
        except Exception as exc:  # database container may still be starting
            log.warning("Database not ready (attempt %s/%s): %s", attempt, DATABASE_ATTEMPTS, exc)
            if attempt == DATABASE_ATTEMPTS:
                log.critical("Database not ready after %s attempts; the process stops", DATABASE_ATTEMPTS)
                # Docker restarts the container; never serve requests without tables.
                raise SystemExit(1) from exc
            time.sleep(DATABASE_RETRY_SECONDS)
    log_configuration()
    yield
    reset_service_token_provider()
    close_http_client()


app = FastAPI(
    title="University Cafeteria Orders Service API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_exception_handler(ApiError, api_error_handler)
app.add_exception_handler(RequestValidationError, validation_error_handler)
app.add_exception_handler(Exception, unhandled_error_handler)


@app.middleware("http")
async def correlation_id_middleware(request: Request, call_next):
    # Same rule as the gateway: keep a valid UUID, otherwise generate a new one.
    correlation_id = request.headers.get("X-Correlation-ID", "")
    if not CORRELATION_ID_PATTERN.fullmatch(correlation_id):
        correlation_id = str(uuid.uuid4())
    token = correlation_id_var.set(correlation_id)
    started = time.perf_counter()
    try:
        try:
            response = await call_next(request)
        except Exception:
            response = await unhandled_error_handler(request, Exception())
        response.headers["X-Correlation-ID"] = correlation_id
        elapsed_ms = (time.perf_counter() - started) * 1000
        if request.url.path != "/health":
            log.info(
                "%s %s -> %s (%.0f ms) user=%s role=%s",
                request.method, request.url.path, response.status_code, elapsed_ms,
                request.headers.get("X-User-ID", "-"), request.headers.get("X-User-Role", "-"),
            )
        return response
    finally:
        correlation_id_var.reset(token)


@app.get("/health", tags=["Health"])
def health(request: Request):
    try:
        with database.engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except Exception as exc:
        log.error("Health check failed: %s", exc)
        return error_response(503, "SERVICE_NOT_READY", "The Orders Service is not ready.", request.url.path)
    return JSONResponse(
        {
            "status": "UP",
            "service": settings.service_name,
            "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
    )


app.include_router(router)


# Contract first: Swagger UI (/docs) shows the approved contract, not a generated one.
def contract_openapi() -> dict:
    if app.openapi_schema is None:
        with CONTRACT_PATH.open(encoding="utf-8") as fh:
            app.openapi_schema = yaml.safe_load(fh)
    return app.openapi_schema


app.openapi = contract_openapi
