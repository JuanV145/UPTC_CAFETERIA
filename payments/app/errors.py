"""Common error format of the architecture agreement (application/problem+json)."""
from collections.abc import Mapping
import logging
from datetime import datetime, timezone
from http import HTTPStatus

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.routing import Match

from app.logging_config import correlation_id_var

PROBLEM_JSON = "application/problem+json"
log = logging.getLogger("app.errors")


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, details: list[dict] | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details or []


def error_body(status: int, code: str, message: str, path: str, details: list[dict] | None = None) -> dict:
    return {
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "status": status,
        "error": HTTPStatus(status).phrase,
        "code": code,
        "message": message,
        "path": path,
        "correlationId": correlation_id_var.get(),
        "details": details or [],
    }


def error_response(
    status: int,
    code: str,
    message: str,
    path: str,
    details: list[dict] | None = None,
    headers: Mapping[str, str] | None = None,
) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        content=error_body(status, code, message, path, details),
        media_type=PROBLEM_JSON,
        headers=headers,
    )


# --- Domain & security error factories ---------------------------------------------------

def unauthorized(message: str = "A valid bearer token is required.") -> ApiError:
    return ApiError(401, "UNAUTHORIZED", message)


def forbidden(
    message: str = "The authenticated user does not have permission to perform this operation.",
) -> ApiError:
    return ApiError(403, "FORBIDDEN", message)


def payment_not_found() -> ApiError:
    return ApiError(404, "PAYMENT_NOT_FOUND", "The requested payment does not exist.")


def insufficient_balance() -> ApiError:
    return ApiError(422, "INSUFFICIENT_BALANCE", "The wallet balance is not enough to pay the order.")


def validation_error(message: str = "One or more request fields are invalid.", details: list[dict] | None = None) -> ApiError:
    return ApiError(400, "VALIDATION_ERROR", message, details)


# --- Exception handlers ------------------------------------------------------------------

async def api_error_handler(request: Request, exc: ApiError) -> JSONResponse:
    return error_response(exc.status, exc.code, exc.message, request.url.path, exc.details)


def _field_name(loc: tuple) -> str:
    parts = [p for p in loc if p not in ("body", "query", "path", "header")]
    name = ""
    for part in parts:
        if isinstance(part, int):
            name += f"[{part}]"
        else:
            name += f".{part}" if name else str(part)
    return name or "request"


async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    """Convert all FastAPI/Pydantic validation errors to 400 (never 422)."""
    details = [
        {"field": _field_name(tuple(err.get("loc", ()))), "issue": str(err.get("msg", "Invalid value."))}
        for err in exc.errors()
    ]
    return error_response(400, "VALIDATION_ERROR", "One or more request fields are invalid.", request.url.path, details)


def _allowed_methods_headers(request: Request, exc_headers: Mapping[str, str] | None) -> dict[str, str] | None:
    """Collect all HTTP methods matched on this path so 405 responses satisfy RFC 9110 Allow."""
    app = request.scope.get("app")
    if app is not None and hasattr(app, "routes"):
        allowed = [
            method
            for method in ("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
            if any(route.matches({**request.scope, "method": method})[0] is Match.FULL for route in app.routes)
        ]
        if allowed:
            merged = dict(exc_headers or {})
            merged["Allow"] = ", ".join(allowed)
            return merged
    return dict(exc_headers) if exc_headers else None


async def http_exception_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    status = exc.status_code
    code_map = {
        400: ("VALIDATION_ERROR", "The request could not be processed."),
        401: ("UNAUTHORIZED", "A valid bearer token is required."),
        403: ("FORBIDDEN", "The authenticated user does not have permission to perform this operation."),
        404: ("ROUTE_NOT_FOUND", "The requested endpoint does not exist."),
        405: ("METHOD_NOT_ALLOWED", "The HTTP method is not allowed for this route."),
    }
    code, default_msg = code_map.get(status, ("INTERNAL_ERROR", "An unexpected error occurred."))
    message = exc.detail if isinstance(exc.detail, str) and status not in code_map else default_msg
    headers = _allowed_methods_headers(request, exc.headers) if status == 405 else exc.headers
    return error_response(status, code, message, request.url.path, headers=headers)


async def unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
    log.exception("Unhandled error while processing %s %s", request.method, request.url.path)
    return error_response(500, "INTERNAL_ERROR", "An unexpected error occurred.", request.url.path)
