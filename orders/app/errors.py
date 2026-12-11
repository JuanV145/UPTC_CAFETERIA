"""Common error format of the architecture agreement (ErrorResponse)."""
from datetime import datetime, timezone
from http import HTTPStatus

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.logging_config import correlation_id_var

PROBLEM_JSON = "application/problem+json"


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


def error_response(status: int, code: str, message: str, path: str, details: list[dict] | None = None) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        content=error_body(status, code, message, path, details),
        media_type=PROBLEM_JSON,
    )


# --- Shortcuts used by the business code -------------------------------------------------

def unauthorized() -> ApiError:
    return ApiError(401, "UNAUTHORIZED", "A valid bearer token is required.")


def forbidden() -> ApiError:
    return ApiError(403, "FORBIDDEN", "The authenticated user does not have permission to perform this operation.")


def order_not_found() -> ApiError:
    return ApiError(404, "ORDER_NOT_FOUND", "The requested order does not exist.")


def invalid_transition(current: str, target: str) -> ApiError:
    return ApiError(409, "INVALID_TRANSITION", f"The order cannot move from {current} to {target}.")


# --- Exception handlers -------------------------------------------------------------------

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
    details = [{"field": _field_name(tuple(e.get("loc", ()))), "issue": e.get("msg", "Invalid value.")} for e in exc.errors()]
    return error_response(400, "VALIDATION_ERROR", "One or more request fields are invalid.", request.url.path, details)


async def unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
    import logging

    logging.getLogger("app.errors").exception("Unexpected error")
    return error_response(500, "INTERNAL_ERROR", "An unexpected error occurred.", request.url.path)
