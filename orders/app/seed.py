"""Seed data so the service can be tried without loading data by hand.

Creates one demo order per status for a demo customer. Product data matches
the Menu seed data of the acceptance scenario ("Almuerzo ejecutivo" 12000 COP and
"Jugo natural" 4000 COP). Runs only when the orders table is empty.
"""
import logging
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.lifecycle import OrderStatus
from app.models import OrderEntity, OrderItemEntity, utcnow

log = logging.getLogger("app.seed")

DEMO_CUSTOMER_ID = "00000000-0000-0000-0000-00000000c0de"
LUNCH = ("94e4c10e-1332-48f9-b50f-d8eeae97d2e0", "Almuerzo ejecutivo", 12000)
JUICE = ("54363db5-b4cc-4191-b85f-08ed768d5a2b", "Jugo natural", 4000)

SEED_ORDERS = [
    ("11111111-1111-4111-8111-000000000001", OrderStatus.CREATED, [(LUNCH, 1), (JUICE, 1)], None),
    ("11111111-1111-4111-8111-000000000002", OrderStatus.PAID, [(LUNCH, 1)], "22222222-2222-4222-8222-000000000002"),
    ("11111111-1111-4111-8111-000000000003", OrderStatus.IN_PREPARATION, [(JUICE, 2)], "22222222-2222-4222-8222-000000000003"),
    ("11111111-1111-4111-8111-000000000004", OrderStatus.READY, [(LUNCH, 2)], "22222222-2222-4222-8222-000000000004"),
    ("11111111-1111-4111-8111-000000000005", OrderStatus.DELIVERED, [(LUNCH, 1), (JUICE, 1)], "22222222-2222-4222-8222-000000000005"),
    ("11111111-1111-4111-8111-000000000006", OrderStatus.CANCELLED, [(JUICE, 1)], None),
]


def seed(session: Session) -> None:
    if session.scalar(select(func.count()).select_from(OrderEntity)):
        return
    base = utcnow() - timedelta(hours=1)
    for offset, (order_id, status, lines, payment_id) in enumerate(SEED_ORDERS):
        when = base + timedelta(minutes=offset)
        order = OrderEntity(
            id=order_id,
            user_id=DEMO_CUSTOMER_ID,
            status=status.value,
            total=0,
            payment_id=payment_id,
            created_at=when,
            updated_at=when,
        )
        for position, ((product_id, name, price), quantity) in enumerate(lines):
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
        session.add(order)
    session.commit()
    log.info("Seed data loaded: %s demo orders for user %s", len(SEED_ORDERS), DEMO_CUSTOMER_ID)
