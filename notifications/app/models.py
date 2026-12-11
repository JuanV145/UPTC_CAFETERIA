"""SQLAlchemy 2 persistence model for notifications."""
import threading
import time
import uuid
from datetime import datetime, timezone

from sqlalchemy import BigInteger, Boolean, DateTime, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

_seq_lock = threading.Lock()
_last_seq = 0


def utcnow() -> datetime:
    """Return the current UTC timestamp."""
    return datetime.now(timezone.utc)


def next_sequence() -> int:
    """Return a strictly increasing integer for deterministic tie-breaking."""
    global _last_seq
    with _seq_lock:
        candidate = time.time_ns()
        if candidate <= _last_seq:
            candidate = _last_seq + 1
        _last_seq = candidate
        return candidate


class NotificationEntity(Base):
    """Persisted user notification generated from an order lifecycle event."""

    __tablename__ = "notifications"
    __table_args__ = (
        Index("ix_notifications_user_created", "user_id", "created_at", "created_seq"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(String(100), index=True, nullable=False)
    order_id: Mapped[str] = mapped_column(String(100), index=True, nullable=False)
    type: Mapped[str] = mapped_column(String(32), nullable=False)
    message: Mapped[str] = mapped_column(String(500), nullable=False)
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_seq: Mapped[int] = mapped_column(BigInteger, default=next_sequence, nullable=False)
