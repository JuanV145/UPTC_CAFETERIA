"""Common RFC 7807-style error responses (application/problem+json)."""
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
    """Domain or security error rendered in the shared ErrorResponse shape."""

    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        details: list[dict[str, str]] | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details or []


def error_body(
    status: int,
    code: str,
    message: str,
    path: str,
    details: list[dict[str, str]] | None = None,
) -> dict[str, object]:
    """Build the exact ErrorResponse payload required across all services."""
    try:
        phrase = HTTPStatus(status).phrase
    except ValueError:
        phrase = "Error"
    return {
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "status": status,
        "error": phrase,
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
    details: list[dict[str, str]] | None = None,
    headers: Mapping[str, str] | None = None,
) -> JSONResponse:
    """Return a JSONResponse with application/problem+json media type."""
    return JSONResponse(
        status_code=status,
        content=error_body(status, code, message, path, details),
        media_type=PROBLEM_JSON,
        headers=headers,
    )


def unauthorized() -> ApiError:
    return ApiError(401, "UNAUTHORIZED", "A valid bearer token is required.")


def forbidden() -> ApiError:
    return ApiError(
        403,
        "FORBIDDEN",
        "The authenticated user does not have permission to perform this operation.",
    )


def notification_not_found() -> ApiError:
    return ApiError(404, "NOTIFICATION_NOT_FOUND", "The requested notification does not exist.")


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
    if name:
        return name
    return "body" if loc == ("body",) else "request"


async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    details = [
        {
            "field": _field_name(tuple(err.get("loc", ()))),
            "issue": str(err.get("msg", "Invalid value.")),
        }
        for err in exc.errors()
    ]
    return error_response(
        400,
        "VALIDATION_ERROR",
        "One or more request fields are invalid.",
        request.url.path,
        details,
    )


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
    code_by_status = {
        400: "VALIDATION_ERROR",
        401: "UNAUTHORIZED",
        403: "FORBIDDEN",
        404: "NOT_FOUND",
        405: "METHOD_NOT_ALLOWED",
    }
    code = code_by_status.get(exc.status_code, "INTERNAL_ERROR")
    message = exc.detail if isinstance(exc.detail, str) else HTTPStatus(exc.status_code).phrase
    headers = _allowed_methods_headers(request, exc.headers) if exc.status_code == 405 else exc.headers
    return error_response(exc.status_code, code, message, request.url.path, headers=headers)


async def unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
    log.exception("Unhandled exception while processing %s %s", request.method, request.url.path)
    return error_response(500, "INTERNAL_ERROR", "An unexpected error occurred.", request.url.path)
