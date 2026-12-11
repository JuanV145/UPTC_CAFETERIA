"""Structured JSON logging to stdout with X-Correlation-ID propagation."""
import contextvars
import json
import logging
import sys
from datetime import datetime, timezone

from app.config import settings

correlation_id_var: contextvars.ContextVar[str] = contextvars.ContextVar("correlation_id", default="-")

_EXTRA_FIELDS = (
    "method",
    "path",
    "status",
    "latencyMs",
    "event",
    "notificationId",
    "userId",
    "orderId",
    "type",
)


class DynamicStdoutHandler(logging.StreamHandler):
    """Writes to the active sys.stdout so container logs and pytest capsys both work."""

    def __init__(self) -> None:
        super().__init__(sys.stdout)

    @property
    def stream(self):
        return sys.stdout

    @stream.setter
    def stream(self, _value) -> None:
        pass


class JsonFormatter(logging.Formatter):
    """Formats every log record as single-line JSON for stdout aggregation."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "timestamp": datetime.fromtimestamp(record.created, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "level": record.levelname,
            "service": settings.service_name,
            "correlationId": getattr(record, "correlationId", None) or correlation_id_var.get(),
        }
        for key in _EXTRA_FIELDS:
            value = getattr(record, key, None)
            if value is not None:
                payload[key] = value
        payload["message"] = record.getMessage()
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False)


def configure_logging(level: str = "INFO") -> None:
    """Configure root logging with structured JSON on stdout."""
    handler = DynamicStdoutHandler()
    handler.setFormatter(JsonFormatter())

    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(level.upper())

    # Disable uvicorn's plain-text access log; middleware emits structured JSON logs instead.
    logging.getLogger("uvicorn.access").disabled = True
    for name in ("uvicorn", "uvicorn.error"):
        uv_logger = logging.getLogger(name)
        uv_logger.handlers = []
        uv_logger.propagate = True
