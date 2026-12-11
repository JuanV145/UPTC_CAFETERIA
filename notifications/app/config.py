"""Service configuration loaded from environment variables."""
import os
from dataclasses import dataclass, field


def _str(name: str, default: str) -> str:
    """Treat empty or whitespace-only variables as undefined."""
    return (os.getenv(name) or "").strip() or default


def _int(name: str, default: int) -> int:
    value = _str(name, "")
    return int(value) if value else default


def _float(name: str, default: float) -> float:
    value = _str(name, "")
    return float(value) if value else default


@dataclass(frozen=True)
class Settings:
    service_name: str = "notifications-service"
    port: int = _int("PORT", 8084)
    # repr=False prevents credentials from appearing in logs or tracebacks.
    database_url: str = field(
        default=_str(
            "DATABASE_URL",
            "postgresql+psycopg://notifications:notifications@localhost:5432/notifications",
        ),
        repr=False,
    )
    gateway_shared_secret: str = field(default=_str("GATEWAY_SHARED_SECRET", ""), repr=False)
    log_level: str = _str("LOG_LEVEL", "INFO")

    db_init_max_attempts: int = _int("DB_INIT_MAX_ATTEMPTS", 8)
    db_init_base_delay_seconds: float = _float("DB_INIT_BASE_DELAY_SECONDS", 0.5)
    db_init_max_delay_seconds: float = _float("DB_INIT_MAX_DELAY_SECONDS", 16.0)


settings = Settings()
