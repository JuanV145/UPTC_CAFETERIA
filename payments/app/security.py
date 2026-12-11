"""Gateway shared secret validation and trusted identity extraction."""
import hmac
import re
import uuid
from dataclasses import dataclass
from enum import Enum

from fastapi import Request

from app.config import settings
from app.errors import forbidden, unauthorized

UUID_PATTERN = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")


class Role(str, Enum):
    CUSTOMER = "CUSTOMER"
    CAFETERIA = "CAFETERIA"
    ADMIN = "ADMIN"
    SERVICE = "SERVICE"


@dataclass(frozen=True)
class CurrentUser:
    user_id: str
    role: Role


def is_gateway_secret_valid(received: str | None) -> bool:
    """Constant-time verification; fails closed if GATEWAY_SHARED_SECRET is empty."""
    expected = settings.gateway_shared_secret
    if not expected or not received:
        return False
    return hmac.compare_digest(received.encode("latin-1", "replace"), expected.encode("utf-8"))


def parse_uuid(value: str | None) -> str | None:
    if not value:
        return None
    candidate = value.strip()
    if not UUID_PATTERN.fullmatch(candidate):
        return None
    try:
        return str(uuid.UUID(candidate))
    except ValueError:
        return None


def authenticate_gateway_headers(
    x_gateway_secret: str | None,
    x_user_id: str | None,
    x_user_role: str | None,
) -> CurrentUser:
    if not is_gateway_secret_valid(x_gateway_secret):
        raise unauthorized()

    normalized_user_id = parse_uuid(x_user_id)
    if not normalized_user_id:
        raise unauthorized("A valid X-User-ID UUID header is required.")

    if not x_user_role or not x_user_role.strip():
        raise unauthorized("A valid X-User-Role header is required.")
    try:
        role = Role(x_user_role.strip().upper())
    except ValueError as exc:
        raise unauthorized("A valid X-User-Role header is required.") from exc

    return CurrentUser(user_id=normalized_user_id, role=role)


def current_user(request: Request) -> CurrentUser:
    cached = getattr(request.state, "current_user", None)
    if isinstance(cached, CurrentUser):
        return cached
    return authenticate_gateway_headers(
        request.headers.get("X-Gateway-Secret"),
        request.headers.get("X-User-ID"),
        request.headers.get("X-User-Role"),
    )


def require_role(user: CurrentUser, *roles: Role) -> None:
    if user.role not in roles:
        raise forbidden()
