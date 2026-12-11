"""Test setup: in-memory SQLite and fake Menu/Payments/Notifications.

The fakes behave like the contracts of the other teams, so the business rules
are tested without starting any other container.
"""
import os

os.environ.setdefault("SEED_DATA", "false")
os.environ.setdefault("DATABASE_URL", "sqlite+pysqlite:///:memory:")
os.environ.setdefault("GATEWAY_SHARED_SECRET", "test-gateway-secret")

import uuid  # noqa: E402

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app import database  # noqa: E402
from app.clients import (  # noqa: E402
    MenuProduct,
    PaymentResult,
    ProductNotFoundError,
    get_menu_client,
    get_notifications_client,
    get_payments_client,
    payments_unavailable,
    menu_unavailable,
)
from app.database import Base  # noqa: E402
from app.errors import ApiError  # noqa: E402
from app.main import app  # noqa: E402

LUNCH_ID = "94e4c10e-1332-48f9-b50f-d8eeae97d2e0"
JUICE_ID = "54363db5-b4cc-4191-b85f-08ed768d5a2b"
SOLD_OUT_ID = "a1b2c3d4-0000-4000-8000-0000000000ff"
EXPENSIVE_ID = "a1b2c3d4-0000-4000-8000-00000000beef"
UNKNOWN_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff"

GATEWAY_SECRET = os.environ["GATEWAY_SHARED_SECRET"]


def gateway_headers(user_id=None, role=None, secret=GATEWAY_SECRET):
    """Headers added by the gateway. Use None to leave one out, or a wrong `secret`."""
    headers = {"X-Gateway-Secret": secret, "X-User-ID": user_id, "X-User-Role": role}
    return {name: value for name, value in headers.items() if value is not None}


ANA = gateway_headers("ana-0001", "CUSTOMER")
BOB = gateway_headers("bob-0002", "CUSTOMER")
CAFETERIA = gateway_headers("staff-0001", "CAFETERIA")
ADMIN = gateway_headers("admin-0001", "ADMIN")


class FakeMenu:
    def __init__(self):
        self.down = False
        self.calls: list[tuple[str, str]] = []
        self.products = {
            LUNCH_ID: MenuProduct(LUNCH_ID, "Executive lunch", 12000, True),
            JUICE_ID: MenuProduct(JUICE_ID, "Natural juice", 4000, True),
            SOLD_OUT_ID: MenuProduct(SOLD_OUT_ID, "Fruit salad", 6000, False),
            EXPENSIVE_ID: MenuProduct(EXPENSIVE_ID, "Family lunch", 60000, True),
        }

    def get_product(self, product_id, user):
        self.calls.append((product_id, user.user_id))
        if self.down:
            raise menu_unavailable()
        if product_id not in self.products:
            raise ProductNotFoundError(product_id)
        return self.products[product_id]


class FakePayments:
    def __init__(self):
        self.down = False
        self.wallets: dict[str, int] = {}
        self.by_order: dict[str, PaymentResult] = {}
        self.calls = 0

    def pay(self, order_id, user_id, amount):
        self.calls += 1
        if self.down:
            raise payments_unavailable()
        if order_id in self.by_order:
            return self.by_order[order_id]
        balance = self.wallets.setdefault(user_id, 50000)
        if balance < amount:
            raise ApiError(422, "INSUFFICIENT_BALANCE", "The wallet balance is not enough to pay the order.")
        self.wallets[user_id] = balance - amount
        result = PaymentResult(str(uuid.uuid4()), self.wallets[user_id])
        self.by_order[order_id] = result
        return result


class FakeNotifications:
    def __init__(self):
        self.down = False
        self.sent: list[tuple[str, str, str]] = []

    def notify(self, user_id, order_id, notification_type):
        if self.down:
            return False
        self.sent.append((user_id, order_id, notification_type))
        return True


@pytest.fixture()
def fakes():
    return {"menu": FakeMenu(), "payments": FakePayments(), "notifications": FakeNotifications()}


@pytest.fixture()
def client(fakes, monkeypatch):
    engine = create_engine(
        "sqlite+pysqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    monkeypatch.setattr(database, "engine", engine)
    monkeypatch.setattr(database, "SessionLocal", sessionmaker(bind=engine, autoflush=False, expire_on_commit=False))
    Base.metadata.create_all(engine)

    app.dependency_overrides[get_menu_client] = lambda: fakes["menu"]
    app.dependency_overrides[get_payments_client] = lambda: fakes["payments"]
    app.dependency_overrides[get_notifications_client] = lambda: fakes["notifications"]
    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client
    app.dependency_overrides.clear()
    engine.dispose()


@pytest.fixture()
def create_order(client):
    def _create(items=None, headers=ANA):
        items = items or [{"productId": LUNCH_ID, "quantity": 1}, {"productId": JUICE_ID, "quantity": 1}]
        return client.post("/api/v1/orders", json={"items": items}, headers=headers)

    return _create
