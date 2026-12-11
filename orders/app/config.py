"""Service configuration read from environment variables."""
import os
from dataclasses import dataclass, field


def _str(name: str, default: str) -> str:
    """Empty or blank variables count as undefined (docker compose passes "" for them)."""
    return (os.getenv(name) or "").strip() or default


def _url(name: str, default: str) -> str:
    return _str(name, default).rstrip("/")


def _bool(name: str, default: bool) -> bool:
    value = _str(name, "")
    if not value:
        return default
    return value.lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    service_name: str = "orders-service"
    port: int = int(_str("PORT", "8082"))
    # repr=False: credentials never end up in a log or a traceback.
    database_url: str = field(
        default=_str("DATABASE_URL", "postgresql+psycopg://orders:orders@localhost:5432/orders"),
        repr=False,
    )

    # Service-to-service calls go through the API Gateway (ADR003). The three
    # service URLs only need to be set to bypass it, e.g. to use the mocks.
    api_gateway_url: str = _url("API_GATEWAY_URL", "http://localhost:8080")
    menu_service_url: str = _url("MENU_SERVICE_URL", api_gateway_url)
    payments_service_url: str = _url("PAYMENTS_SERVICE_URL", api_gateway_url)
    notifications_service_url: str = _url("NOTIFICATIONS_SERVICE_URL", api_gateway_url)

    keycloak_token_url: str = _url(
        "KEYCLOAK_TOKEN_URL", "http://localhost:8180/realms/cafeteria/protocol/openid-connect/token"
    )
    service_client_id: str = _str("SERVICE_CLIENT_ID", "svc-orders")
    service_client_secret: str = field(default=_str("SERVICE_CLIENT_SECRET", ""), repr=False)
    gateway_shared_secret: str = field(default=_str("GATEWAY_SHARED_SECRET", ""), repr=False)

    http_timeout_seconds: float = float(_str("HTTP_TIMEOUT_SECONDS", "3"))
    notifications_timeout_seconds: float = float(_str("NOTIFICATIONS_TIMEOUT_SECONDS", "2"))

    seed_data: bool = _bool("SEED_DATA", True)
    log_level: str = _str("LOG_LEVEL", "INFO")


settings = Settings()
