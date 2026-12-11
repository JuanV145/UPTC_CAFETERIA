"""Pydantic v2 request and response schemas aligned with .docs/openapi.yaml."""
import re
import uuid
from datetime import datetime, timezone
from enum import Enum

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models import NotificationEntity

_UUID_PATTERN = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")


class NotificationType(str, Enum):
    ORDER_PAID = "ORDER_PAID"
    ORDER_READY = "ORDER_READY"


class CreateNotificationRequest(BaseModel):
    """Payload accepted by POST /api/v1/notifications."""

    model_config = ConfigDict(extra="forbid")

    userId: str = Field(min_length=1, max_length=100)
    orderId: str = Field(min_length=1, max_length=100)
    type: NotificationType

    @field_validator("userId", "orderId")
    @classmethod
    def require_non_blank(cls, value: str) -> str:
        if "\x00" in value:
            raise ValueError("Value must not contain null bytes.")
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Value must not be blank.")
        return cleaned

    @field_validator("userId")
    @classmethod
    def normalize_user_uuid(cls, value: str) -> str:
        if _UUID_PATTERN.fullmatch(value):
            return str(uuid.UUID(value))
        return value


class NotificationResponse(BaseModel):
    """Response representation of a Notification."""

    model_config = ConfigDict(extra="forbid")

    id: str
    userId: str
    orderId: str
    type: NotificationType
    message: str
    isRead: bool
    createdAt: str
    readAt: str | None

    @staticmethod
    def _format_ts(value: datetime) -> str:
        if value.tzinfo is not None:
            value = value.astimezone(timezone.utc)
        return value.strftime("%Y-%m-%dT%H:%M:%SZ")

    @classmethod
    def from_entity(cls, entity: NotificationEntity) -> "NotificationResponse":
        return cls(
            id=entity.id,
            userId=entity.user_id,
            orderId=entity.order_id,
            type=NotificationType(entity.type),
            message=entity.message,
            isRead=entity.is_read,
            createdAt=cls._format_ts(entity.created_at),
            readAt=cls._format_ts(entity.read_at) if entity.read_at is not None else None,
        )
