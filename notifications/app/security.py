"""Gateway secret validation and trusted identity extraction."""
import hmac
import re
import uuid
from dataclasses import dataclass
from enum import Enum

from fastapi import Depends, Header, Request

from app import config
from app.errors import forbidden, unauthorized

# Exposed so tests can monkeypatch `security.settings` like in sibling services.
settings = config.settings

UUID_PATTERN = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")


class Role(str, Enum):
    CUSTOMER = "CUSTOMER"
    CAFETERIA = "CAFETERIA"
    ADMIN = "ADMIN"
    SERVICE = "SERVICE"


@dataclass(frozen=True)
class CurrentUser:
    """Authenticated caller identity forwarded by the API Gateway."""

    user_id: str
    role: Role


def is_gateway_secret_valid(received: str | None) -> bool:
    """Constant-time validation of X-Gateway-Secret; fails closed if unconfigured."""
    expected = settings.gateway_shared_secret
    if not expected or not received:
        return False
    return hmac.compare_digest(received.encode("latin-1", "replace"), expected.encode("utf-8"))


def parse_gateway_user_id(raw_user_id: str | None) -> str:
    """Require a valid hyphenated UUID in X-User-ID."""
    if not raw_user_id:
        raise unauthorized()
    cleaned = raw_user_id.strip()
    if not UUID_PATTERN.fullmatch(cleaned):
        raise unauthorized()
    return str(uuid.UUID(cleaned))


def parse_gateway_role(raw_user_role: str | None) -> Role:
    """Require a valid role in {CUSTOMER, CAFETERIA, ADMIN, SERVICE}."""
    if not raw_user_role:
        raise unauthorized()
    try:
        return Role(raw_user_role.strip().upper())
    except ValueError as exc:
        raise unauthorized() from exc


def authenticate_gateway_headers(
    x_gateway_secret: str | None,
    x_user_id: str | None,
    x_user_role: str | None,
) -> CurrentUser:
    """Validate X-Gateway-Secret (first) and forwarded identity headers."""
    if not is_gateway_secret_valid(x_gateway_secret):
        raise unauthorized()
    user_id = parse_gateway_user_id(x_user_id)
    role = parse_gateway_role(x_user_role)
    return CurrentUser(user_id=user_id, role=role)


def current_user(
    request: Request,
    x_gateway_secret: str | None = Header(default=None, alias="X-Gateway-Secret", include_in_schema=False),
    x_user_id: str | None = Header(default=None, alias="X-User-ID", include_in_schema=False),
    x_user_role: str | None = Header(default=None, alias="X-User-Role", include_in_schema=False),
) -> CurrentUser:
    """FastAPI dependency returning the authenticated caller."""
    cached = getattr(request.state, "current_user", None)
    if isinstance(cached, CurrentUser):
        return cached
    return authenticate_gateway_headers(x_gateway_secret, x_user_id, x_user_role)


def require_role(user: CurrentUser, *roles: Role) -> None:
    """Raise 403 FORBIDDEN when the authenticated role is not allowed."""
    if user.role not in roles:
        raise forbidden()


def require_roles(*roles: Role):
    """Dependency factory enforcing endpoint RBAC before request handling."""

    def _checker(user: CurrentUser = Depends(current_user)) -> CurrentUser:
        require_role(user, *roles)
        return user

    return _checker
