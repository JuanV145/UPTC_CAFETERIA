"""API, business rule, validation, and contract tests for Payments Service."""
import uuid

import pytest

from tests.conftest import (
    ADMIN_HEADERS,
    ANA_HEADERS,
    ANA_ID,
    BOB_ID,
    SERVICE_HEADERS,
    assert_problem_error,
    validate_contract_schema,
)


def test_ana_scenario_wallet_payment_insufficient_topup_and_retry(client):
    # 1. Ana's wallet is auto-created on first access with 50,000 COP.
    wallet_res = client.get("/api/v1/wallets/me", headers=ANA_HEADERS)
    assert wallet_res.status_code == 200, wallet_res.text
    wallet = wallet_res.json()
    assert wallet["userId"] == ANA_ID
    assert wallet["balance"] == 50000
    validate_contract_schema(wallet, "Wallet")

    # 2. Order payment of 16,000 COP -> 201 APPROVED, remainingBalance = 34,000 COP.
    pay1_res = client.post(
        "/api/v1/payments",
        json={"orderId": "order-ana-001", "userId": ANA_ID, "amount": 16000},
        headers=SERVICE_HEADERS,
    )
    assert pay1_res.status_code == 201, pay1_res.text
    pay1 = pay1_res.json()
    assert pay1["orderId"] == "order-ana-001"
    assert pay1["userId"] == ANA_ID
    assert pay1["amount"] == 16000
    assert pay1["status"] == "APPROVED"
    assert pay1["remainingBalance"] == 34000
    assert pay1_res.headers["Location"] == f"/api/v1/payments/{pay1['id']}"
    validate_contract_schema(pay1, "Payment")

    # Wallet balance reflects deduction.
    assert client.get("/api/v1/wallets/me", headers=ANA_HEADERS).json()["balance"] == 34000

    # Owner and ADMIN can retrieve the payment.
    owner_get = client.get(f"/api/v1/payments/{pay1['id']}", headers=ANA_HEADERS)
    assert owner_get.status_code == 200
    assert owner_get.json() == pay1
    admin_get = client.get(f"/api/v1/payments/{pay1['id']}", headers=ADMIN_HEADERS)
    assert admin_get.status_code == 200
    assert admin_get.json() == pay1

    # 3. Payment of 60,000 COP with balance 34,000 -> 422 INSUFFICIENT_BALANCE, balance untouched.
    failed_order_id = "order-ana-big-002"
    fail_res = client.post(
        "/api/v1/payments",
        json={"orderId": failed_order_id, "userId": ANA_ID, "amount": 60000},
        headers=SERVICE_HEADERS,
    )
    assert_problem_error(fail_res, 422, "INSUFFICIENT_BALANCE")
    assert client.get("/api/v1/wallets/me", headers=ANA_HEADERS).json()["balance"] == 34000

    # 4. ADMIN tops up 30,000 COP -> 201 balance = 64,000 COP.
    topup_res = client.post(
        f"/api/v1/wallets/{ANA_ID}/top-ups",
        json={"amount": 30000},
        headers=ADMIN_HEADERS,
    )
    assert topup_res.status_code == 201, topup_res.text
    topup_body = topup_res.json()
    assert topup_body["userId"] == ANA_ID
    assert topup_body["balance"] == 64000
    validate_contract_schema(topup_body, "Wallet")

    # 5. Retrying the EXACT SAME orderId that previously failed with 422 now approves!
    retry_res = client.post(
        "/api/v1/payments",
        json={"orderId": failed_order_id, "userId": ANA_ID, "amount": 60000},
        headers=SERVICE_HEADERS,
    )
    assert retry_res.status_code == 201, retry_res.text
    retry_body = retry_res.json()
    assert retry_body["orderId"] == failed_order_id
    assert retry_body["status"] == "APPROVED"
    assert retry_body["remainingBalance"] == 4000
    assert retry_res.headers["Location"] == f"/api/v1/payments/{retry_body['id']}"
    validate_contract_schema(retry_body, "Payment")
    assert client.get("/api/v1/wallets/me", headers=ANA_HEADERS).json()["balance"] == 4000


def test_sequential_payment_idempotency_does_not_double_charge(client):
    payload = {"orderId": "order-idem-001", "userId": ANA_ID, "amount": 20000}
    first = client.post("/api/v1/payments", json=payload, headers=SERVICE_HEADERS)
    second = client.post("/api/v1/payments", json=payload, headers=SERVICE_HEADERS)

    assert first.status_code == 201
    assert second.status_code == 201
    assert first.json() == second.json()
    assert second.headers["Location"] == f"/api/v1/payments/{first.json()['id']}"
    assert client.get("/api/v1/wallets/me", headers=ANA_HEADERS).json()["balance"] == 30000


def test_topup_auto_creates_wallet_for_new_customer(client):
    res = client.post(
        f"/api/v1/wallets/{BOB_ID}/top-ups",
        json={"amount": 25000},
        headers=ADMIN_HEADERS,
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["userId"] == BOB_ID
    assert body["balance"] == 75000
    validate_contract_schema(body, "Wallet")


def test_failed_payment_on_brand_new_user_does_not_freeze_order(client):
    new_user_id = str(uuid.uuid4())
    order_id = "order-fresh-user-001"

    r1 = client.post(
        "/api/v1/payments",
        json={"orderId": order_id, "userId": new_user_id, "amount": 60000},
        headers=SERVICE_HEADERS,
    )
    assert_problem_error(r1, 422, "INSUFFICIENT_BALANCE")

    topup = client.post(
        f"/api/v1/wallets/{new_user_id}/top-ups",
        json={"amount": 15000},
        headers=ADMIN_HEADERS,
    )
    assert topup.status_code == 201
    assert topup.json()["balance"] == 65000

    r2 = client.post(
        "/api/v1/payments",
        json={"orderId": order_id, "userId": new_user_id, "amount": 60000},
        headers=SERVICE_HEADERS,
    )
    assert r2.status_code == 201
    assert r2.json()["remainingBalance"] == 5000


def test_get_payment_not_found_returns_404(client):
    missing_id = str(uuid.uuid4())
    res = client.get(f"/api/v1/payments/{missing_id}", headers=ANA_HEADERS)
    assert_problem_error(res, 404, "PAYMENT_NOT_FOUND")


@pytest.mark.parametrize(
    "payload",
    [
        {"orderId": "ord-1", "userId": ANA_ID, "amount": 0},
        {"orderId": "ord-1", "userId": ANA_ID, "amount": -1000},
        {"orderId": "ord-1", "userId": ANA_ID, "amount": 1000.0},
        {"orderId": "ord-1", "userId": ANA_ID, "amount": 1000.5},
        {"orderId": "ord-1", "userId": ANA_ID, "amount": True},
        {"orderId": "ord-1", "userId": ANA_ID, "amount": False},
        {"orderId": "ord-1", "userId": ANA_ID, "amount": "1000"},
        {"orderId": "ord-1", "userId": ANA_ID, "amount": 10**20},
        {"orderId": "ord-1", "userId": ANA_ID, "amount": 1000, "extraField": "nope"},
        {"orderId": "", "userId": ANA_ID, "amount": 1000},
        {"orderId": "   ", "userId": ANA_ID, "amount": 1000},
        {"orderId": 12345, "userId": ANA_ID, "amount": 1000},
        {"orderId": "ord-1", "userId": "not-a-uuid", "amount": 1000},
        {"orderId": "ord-1", "userId": 123, "amount": 1000},
    ],
)
def test_create_payment_validation_errors_always_return_400(client, payload):
    res = client.post("/api/v1/payments", json=payload, headers=SERVICE_HEADERS)
    body = assert_problem_error(res, 400, "VALIDATION_ERROR")
    assert len(body["details"]) >= 1
    assert all("field" in d and "issue" in d for d in body["details"])


@pytest.mark.parametrize(
    "payload",
    [
        {"amount": 0},
        {"amount": -500},
        {"amount": 5000.0},
        {"amount": 5000.75},
        {"amount": True},
        {"amount": "5000"},
        {"amount": 10**20},
        {"amount": 5000, "unexpected": 1},
    ],
)
def test_topup_validation_errors_always_return_400(client, payload):
    res = client.post(f"/api/v1/wallets/{ANA_ID}/top-ups", json=payload, headers=ADMIN_HEADERS)
    body = assert_problem_error(res, 400, "VALIDATION_ERROR")
    assert len(body["details"]) >= 1


def test_invalid_uuid_path_and_malformed_json_return_400(client):
    assert_problem_error(client.get("/api/v1/payments/not-a-uuid", headers=ANA_HEADERS), 400, "VALIDATION_ERROR")
    assert_problem_error(
        client.post(f"/api/v1/wallets/not-a-uuid/top-ups", json={"amount": 1000}, headers=ADMIN_HEADERS),
        400,
        "VALIDATION_ERROR",
    )
    malformed = client.post(
        "/api/v1/payments",
        content="{invalid-json",
        headers={**SERVICE_HEADERS, "Content-Type": "application/json"},
    )
    assert_problem_error(malformed, 400, "VALIDATION_ERROR")


def test_topup_overflow_returns_400(client):
    res = client.post(
        f"/api/v1/wallets/{ANA_ID}/top-ups",
        json={"amount": 9_223_372_036_854_775_807},
        headers=ADMIN_HEADERS,
    )
    assert_problem_error(res, 400, "VALIDATION_ERROR")


def test_unknown_route_and_method_return_problem_json(client):
    assert_problem_error(client.get("/api/v1/does-not-exist", headers=ANA_HEADERS), 404, "ROUTE_NOT_FOUND")
    method_res = client.delete("/api/v1/wallets/me", headers=ANA_HEADERS)
    assert_problem_error(method_res, 405, "METHOD_NOT_ALLOWED")
    assert "GET" in method_res.headers.get("Allow", "")
