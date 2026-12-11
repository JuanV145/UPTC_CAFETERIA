"""Service configuration loaded from environment variables."""
import os
from dataclasses import dataclass, field


def _str(name: str, default: str) -> str:
    """Treat blank or whitespace-only variables as undefined."""
    return (os.getenv(name) or "").strip() or default


def _int(name: str, default: int) -> int:
    raw = _str(name, "")
    return int(raw) if raw else default


def _float(name: str, default: float) -> float:
    raw = _str(name, "")
    return float(raw) if raw else default


@dataclass(frozen=True)
class Settings:
    service_name: str = "payments-service"
    port: int = _int("PORT", 8083)
    # repr=False ensures database credentials and secrets never leak into logs or tracebacks.
    database_url: str = field(
        default=_str("DATABASE_URL", "postgresql+psycopg://payments:payments@localhost:5432/payments"),
        repr=False,
    )
    gateway_shared_secret: str = field(default=_str("GATEWAY_SHARED_SECRET", ""), repr=False)
    initial_wallet_balance: int = _int("INITIAL_WALLET_BALANCE", 50000)
    log_level: str = _str("LOG_LEVEL", "INFO")
    db_connect_attempts: int = _int("DB_CONNECT_ATTEMPTS", 10)
    db_retry_initial_seconds: float = _float("DB_RETRY_INITIAL_SECONDS", 0.5)
    db_retry_max_seconds: float = _float("DB_RETRY_MAX_SECONDS", 8.0)


settings = Settings()
INITIAL_WALLET_BALANCE = settings.initial_wallet_balance
