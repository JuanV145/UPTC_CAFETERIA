"""Real multi-threaded concurrency tests for wallet creation, idempotency, and balance locking."""
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app import database
from app.database import Base, create_db_engine
from app.main import app
from app.models import PaymentEntity, WalletEntity
from tests.conftest import ADMIN_HEADERS, ANA_HEADERS, ANA_ID, SERVICE_HEADERS, gateway_headers


@pytest.fixture()
def concurrent_env(tmp_path, monkeypatch):
    db_file = tmp_path / "payments_concurrent.db"
    db_engine = create_db_engine(f"sqlite+pysqlite:///{db_file}")
    session_factory = sessionmaker(bind=db_engine, autoflush=False, expire_on_commit=False)
    monkeypatch.setattr(database, "engine", db_engine)
    monkeypatch.setattr(database, "SessionLocal", session_factory)
    Base.metadata.create_all(bind=db_engine)
    yield session_factory
    db_engine.dispose()


def test_concurrent_same_order_id_charges_only_once(concurrent_env):
    user_id = str(uuid.uuid4())
    order_id = f"concurrent-idem-{uuid.uuid4()}"
    # Amount 30,000 > 50,000 / 2: verifies double-check under lock prevents false 422 as well as double debit.
    payload = {"orderId": order_id, "userId": user_id, "amount": 30000}
    threads = 4
    barrier = threading.Barrier(threads)

    def send_request():
        with TestClient(app, raise_server_exceptions=False) as local_client:
            barrier.wait(timeout=5)
            return local_client.post("/api/v1/payments", json=payload, headers=SERVICE_HEADERS)

    with ThreadPoolExecutor(max_workers=threads) as pool:
        responses = [f.result() for f in [pool.submit(send_request) for _ in range(threads)]]

    assert all(r.status_code == 201 for r in responses), [r.text for r in responses]
    bodies = [r.json() for r in responses]
    payment_ids = {b["id"] for b in bodies}
    assert len(payment_ids) == 1
    assert all(b["remainingBalance"] == 20000 for b in bodies)

    with concurrent_env() as session:
        wallet = session.scalars(select(WalletEntity).where(WalletEntity.user_id == user_id)).one()
        payments = session.scalars(select(PaymentEntity).where(PaymentEntity.order_id == order_id)).all()
        assert wallet.balance == 20000
        assert len(payments) == 1


def test_concurrent_distinct_orders_exceeding_balance_never_go_negative(concurrent_env):
    user_id = str(uuid.uuid4())
    order_a = f"concurrent-a-{uuid.uuid4()}"
    order_b = f"concurrent-b-{uuid.uuid4()}"
    barrier = threading.Barrier(2)

    def send_payment(order_id: str):
        with TestClient(app, raise_server_exceptions=False) as local_client:
            barrier.wait(timeout=5)
            return local_client.post(
                "/api/v1/payments",
                json={"orderId": order_id, "userId": user_id, "amount": 30000},
                headers=SERVICE_HEADERS,
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        f_a = pool.submit(send_payment, order_a)
        f_b = pool.submit(send_payment, order_b)
        res_a, res_b = f_a.result(), f_b.result()

    statuses = sorted([res_a.status_code, res_b.status_code])
    assert statuses == [201, 422], [(res_a.status_code, res_a.text), (res_b.status_code, res_b.text)]

    approved_res = res_a if res_a.status_code == 201 else res_b
    rejected_res = res_b if res_a.status_code == 201 else res_a
    rejected_order_id = order_b if res_a.status_code == 201 else order_a

    assert approved_res.json()["status"] == "APPROVED"
    assert approved_res.json()["remainingBalance"] == 20000
    assert rejected_res.json()["code"] == "INSUFFICIENT_BALANCE"

    with concurrent_env() as session:
        wallet = session.scalars(select(WalletEntity).where(WalletEntity.user_id == user_id)).one()
        payments = session.scalars(select(PaymentEntity).where(PaymentEntity.user_id == user_id)).all()
        assert wallet.balance == 20000
        assert len(payments) == 1

    # After an ADMIN top-up, retrying the rejected orderId must succeed.
    with TestClient(app, raise_server_exceptions=False) as local_client:
        topup = local_client.post(
            f"/api/v1/wallets/{user_id}/top-ups",
            json={"amount": 20000},
            headers=ADMIN_HEADERS,
        )
        assert topup.status_code == 201
        assert topup.json()["balance"] == 40000

        retry = local_client.post(
            "/api/v1/payments",
            json={"orderId": rejected_order_id, "userId": user_id, "amount": 30000},
            headers=SERVICE_HEADERS,
        )
        assert retry.status_code == 201
        assert retry.json()["remainingBalance"] == 10000


def test_concurrent_wallet_auto_creation_and_topups(concurrent_env):
    user_id = str(uuid.uuid4())
    cust_headers = gateway_headers(user_id, "CUSTOMER")
    threads = 4
    barrier = threading.Barrier(threads)

    def get_wallet():
        with TestClient(app, raise_server_exceptions=False) as local_client:
            barrier.wait(timeout=5)
            return local_client.get("/api/v1/wallets/me", headers=cust_headers)

    with ThreadPoolExecutor(max_workers=threads) as pool:
        results = [f.result() for f in [pool.submit(get_wallet) for _ in range(threads)]]

    assert all(r.status_code == 200 for r in results)
    assert all(r.json()["balance"] == 50000 for r in results)

    # Concurrent top-ups must accumulate cleanly without lost updates.
    barrier2 = threading.Barrier(threads)

    def topup():
        with TestClient(app, raise_server_exceptions=False) as local_client:
            barrier2.wait(timeout=5)
            return local_client.post(
                f"/api/v1/wallets/{user_id}/top-ups",
                json={"amount": 10000},
                headers=ADMIN_HEADERS,
            )

    with ThreadPoolExecutor(max_workers=threads) as pool:
        topup_results = [f.result() for f in [pool.submit(topup) for _ in range(threads)]]

    assert all(r.status_code == 201 for r in topup_results)
    with concurrent_env() as session:
        wallet = session.scalars(select(WalletEntity).where(WalletEntity.user_id == user_id)).one()
        assert wallet.balance == 90000
        assert ANA_ID != user_id


def test_integrity_error_collision_recovers_existing_approved_payment(client, monkeypatch):
    from sqlalchemy.exc import IntegrityError

    from app import service as service_module

    order_id = f"collision-{uuid.uuid4()}"
    first = client.post(
        "/api/v1/payments",
        json={"orderId": order_id, "userId": ANA_ID, "amount": 10000},
        headers=SERVICE_HEADERS,
    )
    assert first.status_code == 201

    original_find = service_module.PaymentService._find_payment_by_order
    call_count = {"n": 0}

    def stale_then_real(self, oid: str):
        call_count["n"] += 1
        # Simulate concurrent race: initial fast-path and under-lock recheck see None before commit collides.
        if call_count["n"] <= 2:
            return None
        return original_find(self, oid)

    monkeypatch.setattr(service_module.PaymentService, "_find_payment_by_order", stale_then_real)

    # Confirm IntegrityError recovery returns the original approved payment with 201 and no double debit.
    try:
        second = client.post(
            "/api/v1/payments",
            json={"orderId": order_id, "userId": ANA_ID, "amount": 10000},
            headers=SERVICE_HEADERS,
        )
    except IntegrityError:
        pytest.fail("IntegrityError should have been recovered idempotently")

    assert second.status_code == 201
    assert second.json() == first.json()
    assert client.get("/api/v1/wallets/me", headers=ANA_HEADERS).json()["balance"] == 40000

