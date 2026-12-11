"""Strict Pydantic v2 request and response schemas aligned with .docs/openapi.yaml."""
from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models import PaymentEntity, WalletEntity
from app.security import parse_uuid

MAX_COP_INT64 = 9_223_372_036_854_775_807

PositiveCopAmount = Annotated[int, Field(strict=True, gt=0, le=MAX_COP_INT64)]
StrictOrderId = Annotated[str, Field(strict=True, min_length=1, max_length=100)]


def _format_utc(value: datetime) -> str:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class CreatePaymentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    orderId: StrictOrderId
    userId: UUID
    amount: PositiveCopAmount

    @field_validator("orderId")
    @classmethod
    def validate_order_id(cls, value: str) -> str:
        if "\x00" in value:
            raise ValueError("orderId must not contain null bytes.")
        stripped = value.strip()
        if not stripped:
            raise ValueError("orderId must not be blank.")
        return stripped

    @field_validator("userId", mode="before")
    @classmethod
    def validate_user_id_uuid(cls, value: object) -> object:
        if isinstance(value, UUID):
            return value
        if not isinstance(value, str) or not parse_uuid(value):
            raise ValueError("userId must be a valid UUID string.")
        return value


class CreateTopUpRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount: PositiveCopAmount


class PaymentResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    orderId: str
    userId: str
    amount: int
    status: Literal["APPROVED"]
    remainingBalance: int
    createdAt: str

    @classmethod
    def from_entity(cls, payment: PaymentEntity) -> "PaymentResponse":
        return cls(
            id=payment.id,
            orderId=payment.order_id,
            userId=payment.user_id,
            amount=payment.amount,
            status="APPROVED",
            remainingBalance=payment.remaining_balance,
            createdAt=_format_utc(payment.created_at),
        )


class WalletResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    userId: str
    balance: int
    updatedAt: str

    @classmethod
    def from_entity(cls, wallet: WalletEntity) -> "WalletResponse":
        return cls(
            userId=wallet.user_id,
            balance=wallet.balance,
            updatedAt=_format_utc(wallet.updated_at),
        )
