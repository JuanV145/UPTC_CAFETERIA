"""HTTP endpoints. Paths, codes and bodies follow .docs/openapi.yaml."""
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.clients import (
    MenuClient,
    NotificationsClient,
    PaymentsClient,
    get_menu_client,
    get_notifications_client,
    get_payments_client,
)
from app.database import get_session
from app.lifecycle import OrderStatus
from app.schemas import CreateOrderRequest, OrderResponse, UpdateOrderStatusRequest
from app.security import CurrentUser, current_user
from app.service import OrderService

router = APIRouter(prefix="/api/v1/orders", tags=["Orders"])


def get_service(
    session: Session = Depends(get_session),
    menu: MenuClient = Depends(get_menu_client),
    payments: PaymentsClient = Depends(get_payments_client),
    notifications: NotificationsClient = Depends(get_notifications_client),
) -> OrderService:
    return OrderService(session, menu, payments, notifications)


@router.post("", status_code=201, response_model=OrderResponse)
def create_order(
    body: CreateOrderRequest,
    response: Response,
    user: CurrentUser = Depends(current_user),
    service: OrderService = Depends(get_service),
) -> OrderResponse:
    order = service.create_order(body, user)
    response.headers["Location"] = f"/api/v1/orders/{order.id}"
    return OrderResponse.from_entity(order)


@router.get("", response_model=list[OrderResponse])
def list_orders(
    status: OrderStatus | None = Query(default=None),
    user: CurrentUser = Depends(current_user),
    service: OrderService = Depends(get_service),
) -> list[OrderResponse]:
    return [OrderResponse.from_entity(o) for o in service.list_orders(user, status)]


@router.get("/{orderId}", response_model=OrderResponse)
def get_order(
    orderId: UUID,
    user: CurrentUser = Depends(current_user),
    service: OrderService = Depends(get_service),
) -> OrderResponse:
    return OrderResponse.from_entity(service.get_order(str(orderId), user))


@router.post("/{orderId}/pay", response_model=OrderResponse)
def pay_order(
    orderId: UUID,
    user: CurrentUser = Depends(current_user),
    service: OrderService = Depends(get_service),
) -> OrderResponse:
    return OrderResponse.from_entity(service.pay_order(str(orderId), user))


@router.patch("/{orderId}/status", response_model=OrderResponse)
def update_order_status(
    orderId: UUID,
    body: UpdateOrderStatusRequest,
    user: CurrentUser = Depends(current_user),
    service: OrderService = Depends(get_service),
) -> OrderResponse:
    order = service.update_status(str(orderId), OrderStatus(body.status), user)
    return OrderResponse.from_entity(order)


@router.post("/{orderId}/cancel", response_model=OrderResponse)
def cancel_order(
    orderId: UUID,
    user: CurrentUser = Depends(current_user),
    service: OrderService = Depends(get_service),
) -> OrderResponse:
    return OrderResponse.from_entity(service.cancel_order(str(orderId), user))
