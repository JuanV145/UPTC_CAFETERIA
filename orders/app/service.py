"""Business rules of the Orders Service."""
import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clients import MenuClient, NotificationsClient, PaymentsClient, ProductNotFoundError
from app.errors import ApiError, invalid_transition, order_not_found
from app.lifecycle import OrderStatus, can_transition
from app.models import OrderEntity, OrderItemEntity, utcnow
from app.schemas import CreateOrderRequest
from app.security import CurrentUser, Role, require_role

log = logging.getLogger("app.service")


class OrderService:
    def __init__(
        self,
        session: Session,
        menu: MenuClient,
        payments: PaymentsClient,
        notifications: NotificationsClient,
    ):
        self.session = session
        self.menu = menu
        self.payments = payments
        self.notifications = notifications

    # ---------------------------------------------------------------- queries

    def _load(self, order_id: str, for_update: bool = False) -> OrderEntity | None:
        stmt = select(OrderEntity).where(OrderEntity.id == order_id)
        if for_update:
            stmt = stmt.with_for_update()
        return self.session.scalars(stmt).first()

    def _load_visible(self, order_id: str, user: CurrentUser, for_update: bool = False) -> OrderEntity:
        """Staff see every order; a customer only sees their own (others get 404)."""
        order = self._load(order_id, for_update)
        if order is None or (not user.is_staff and order.user_id != user.user_id):
            raise order_not_found()
        return order

    def get_order(self, order_id: str, user: CurrentUser) -> OrderEntity:
        return self._load_visible(order_id, user)

    def list_orders(self, user: CurrentUser, status: OrderStatus | None) -> list[OrderEntity]:
        stmt = select(OrderEntity).order_by(OrderEntity.created_at.desc(), OrderEntity.id)
        if not user.is_staff:
            stmt = stmt.where(OrderEntity.user_id == user.user_id)
        if status is not None:
            stmt = stmt.where(OrderEntity.status == status.value)
        return list(self.session.scalars(stmt).all())

    # -------------------------------------------------------------- commands

    def create_order(self, request: CreateOrderRequest, user: CurrentUser) -> OrderEntity:
        require_role(user, Role.CUSTOMER)

        not_found: list[dict] = []
        not_available: list[dict] = []
        lines: list[tuple[int, str, str, int, int]] = []

        for index, item in enumerate(request.items):
            product_id = str(item.productId)
            field = f"items[{index}].productId"
            try:
                product = self.menu.get_product(product_id, user)
            except ProductNotFoundError:
                not_found.append({"field": field, "issue": f"Product {product_id} does not exist."})
                continue
            if not product.is_available:
                not_available.append({"field": field, "issue": f"Product {product_id} is not available."})
                continue
            lines.append((index, product_id, product.name, product.price, item.quantity))

        if not_found:
            raise ApiError(422, "PRODUCT_NOT_FOUND", "One or more products do not exist.", not_found)
        if not_available:
            raise ApiError(409, "PRODUCT_NOT_AVAILABLE", "One or more products are not available.", not_available)

        now = utcnow()
        order = OrderEntity(user_id=user.user_id, status=OrderStatus.CREATED.value, total=0, created_at=now, updated_at=now)
        for position, product_id, name, price, quantity in lines:
            order.items.append(
                OrderItemEntity(
                    position=position,
                    product_id=product_id,
                    product_name=name,
                    unit_price=price,
                    quantity=quantity,
                    subtotal=price * quantity,
                )
            )
        order.total = sum(i.subtotal for i in order.items)
        self.session.add(order)
        self.session.commit()
        log.info("Order %s created for user %s with total %s COP", order.id, user.user_id, order.total)
        return order

    def pay_order(self, order_id: str, user: CurrentUser) -> OrderEntity:
        require_role(user, Role.CUSTOMER)
        # Row lock so two simultaneous "pay" requests cannot both pass the check.
        order = self._load_visible(order_id, user, for_update=True)

        current = OrderStatus(order.status)
        if not can_transition(current, OrderStatus.PAID):
            self.session.rollback()
            raise invalid_transition(current.value, OrderStatus.PAID.value)

        try:
            # Payments is idempotent by orderId: retrying never charges twice.
            result = self.payments.pay(order.id, order.user_id, order.total)
        except ApiError:
            self.session.rollback()
            log.info("Payment for order %s was not completed; order stays CREATED", order.id)
            raise

        order.status = OrderStatus.PAID.value
        order.payment_id = result.payment_id
        order.updated_at = utcnow()
        self.session.commit()
        log.info("Order %s PAID with payment %s", order.id, result.payment_id)

        # Best effort: never blocks the purchase.
        self.notifications.notify(order.user_id, order.id, "ORDER_PAID")
        return order

    def update_status(self, order_id: str, target: OrderStatus, user: CurrentUser) -> OrderEntity:
        require_role(user, Role.CAFETERIA)
        order = self._load_visible(order_id, user, for_update=True)

        current = OrderStatus(order.status)
        if not can_transition(current, target):
            self.session.rollback()
            raise invalid_transition(current.value, target.value)

        order.status = target.value
        order.updated_at = utcnow()
        self.session.commit()
        log.info("Order %s moved from %s to %s", order.id, current.value, target.value)

        if target == OrderStatus.READY:
            self.notifications.notify(order.user_id, order.id, "ORDER_READY")
        return order

    def cancel_order(self, order_id: str, user: CurrentUser) -> OrderEntity:
        require_role(user, Role.CUSTOMER)
        order = self._load_visible(order_id, user, for_update=True)

        current = OrderStatus(order.status)
        if not can_transition(current, OrderStatus.CANCELLED):
            self.session.rollback()
            raise invalid_transition(current.value, OrderStatus.CANCELLED.value)

        order.status = OrderStatus.CANCELLED.value
        order.updated_at = utcnow()
        self.session.commit()
        log.info("Order %s CANCELLED by its owner", order.id)
        return order
