"""Structured JSON logging to stdout with X-Correlation-ID propagation."""
import contextvars
import json
import logging
import sys
from datetime import datetime, timezone

from app.config import settings

correlation_id_var: contextvars.ContextVar[str] = contextvars.ContextVar("correlation_id", default="-")
request_method_var: contextvars.ContextVar[str | None] = contextvars.ContextVar("request_method", default=None)
request_path_var: contextvars.ContextVar[str | None] = contextvars.ContextVar("request_path", default=None)


class JsonLogFormatter(logging.Formatter):
    """Formats every log entry as single-line JSON for stdout aggregation."""

    def format(self, record: logging.LogRecord) -> str:
        timestamp = (
            datetime.fromtimestamp(record.created, tz=timezone.utc)
            .strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]
            + "Z"
        )
        payload: dict[str, object] = {
            "timestamp": timestamp,
            "level": record.levelname,
            "service": settings.service_name,
            "correlationId": correlation_id_var.get(),
            "method": getattr(record, "http_method", None) or request_method_var.get(),
            "path": getattr(record, "http_path", None) or request_path_var.get(),
            "status": getattr(record, "http_status", None),
            "latencyMs": getattr(record, "latency_ms", None),
            "message": record.getMessage(),
        }
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False)


class StdoutStreamHandler(logging.StreamHandler):
    """StreamHandler bound dynamically to sys.stdout so runtime redirections work cleanly."""

    def __init__(self) -> None:
        super().__init__(sys.stdout)

    @property
    def stream(self):
        return sys.stdout

    @stream.setter
    def stream(self, _value) -> None:
        pass


def configure_logging(level: str = "INFO") -> None:
    handler = StdoutStreamHandler()
    handler.setFormatter(JsonLogFormatter())

    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(level.upper())

    # Disable default plain-text Uvicorn access logs; middleware logs every HTTP request in JSON.
    logging.getLogger("uvicorn.access").disabled = True
    for name in ("uvicorn", "uvicorn.error"):
        uv_logger = logging.getLogger(name)
        uv_logger.handlers = []
        uv_logger.propagate = True
