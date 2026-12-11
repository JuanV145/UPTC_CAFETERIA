"""Request and response bodies, aligned with .docs/openapi.yaml."""
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.lifecycle import OrderStatus
from app.models import OrderEntity


class CreateOrderItemRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    productId: UUID
    quantity: int = Field(ge=1, le=20)


class CreateOrderRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[CreateOrderItemRequest] = Field(min_length=1, max_length=20)

    @field_validator("items")
    @classmethod
    def unique_products(cls, items: list[CreateOrderItemRequest]) -> list[CreateOrderItemRequest]:
        seen: set[UUID] = set()
        for item in items:
            if item.productId in seen:
                raise ValueError(f"Product {item.productId} appears more than once; use quantity instead.")
            seen.add(item.productId)
        return items


class UpdateOrderStatusRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["IN_PREPARATION", "READY", "DELIVERED"]


class OrderItemResponse(BaseModel):
    productId: str
    productName: str
    unitPrice: int
    quantity: int
    subtotal: int


class OrderResponse(BaseModel):
    id: str
    userId: str
    status: OrderStatus
    items: list[OrderItemResponse]
    total: int
    paymentId: str | None
    createdAt: str
    updatedAt: str

    @staticmethod
    def _ts(value: datetime) -> str:
        return value.strftime("%Y-%m-%dT%H:%M:%SZ")

    @classmethod
    def from_entity(cls, order: OrderEntity) -> "OrderResponse":
        return cls(
            id=order.id,
            userId=order.user_id,
            status=OrderStatus(order.status),
            items=[
                OrderItemResponse(
                    productId=i.product_id,
                    productName=i.product_name,
                    unitPrice=i.unit_price,
                    quantity=i.quantity,
                    subtotal=i.subtotal,
                )
                for i in order.items
            ],
            total=order.total,
            paymentId=order.payment_id,
            createdAt=cls._ts(order.created_at),
            updatedAt=cls._ts(order.updated_at),
        )
