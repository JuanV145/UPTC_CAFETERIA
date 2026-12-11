"""Trusted identity forwarded by the API Gateway (X-User-ID / X-User-Role).

The gateway validates the JWT. This service never parses tokens; it only reads
the headers that the gateway adds after validation (DEC08). Those headers are
trusted only when X-Gateway-Secret proves that the gateway sent them (ADR003).
"""
import hmac
from dataclasses import dataclass
from enum import Enum

from fastapi import Header

from app.config import settings
from app.errors import forbidden, unauthorized


class Role(str, Enum):
    CUSTOMER = "CUSTOMER"
    CAFETERIA = "CAFETERIA"
    ADMIN = "ADMIN"


@dataclass(frozen=True)
class CurrentUser:
    user_id: str
    role: Role

    @property
    def is_staff(self) -> bool:
        return self.role in (Role.CAFETERIA, Role.ADMIN)


def is_gateway_secret_valid(received: str | None) -> bool:
    """Constant-time comparison. Fails closed when no secret is configured."""
    expected = settings.gateway_shared_secret
    if not expected or not received:
        return False
    # Starlette decodes header bytes as latin-1; encoding back restores the raw bytes.
    return hmac.compare_digest(received.encode("latin-1", "replace"), expected.encode("utf-8"))


def current_user(
    x_gateway_secret: str | None = Header(default=None, alias="X-Gateway-Secret", include_in_schema=False),
    x_user_id: str | None = Header(default=None, alias="X-User-ID", include_in_schema=False),
    x_user_role: str | None = Header(default=None, alias="X-User-Role", include_in_schema=False),
) -> CurrentUser:
    if not is_gateway_secret_valid(x_gateway_secret):
        raise unauthorized()
    if not x_user_id or not x_user_id.strip() or not x_user_role:
        raise unauthorized()
    try:
        role = Role(x_user_role.strip().upper())
    except ValueError:
        raise forbidden()
    return CurrentUser(user_id=x_user_id.strip(), role=role)


def require_role(user: CurrentUser, *roles: Role) -> None:
    if user.role not in roles:
        raise forbidden()
