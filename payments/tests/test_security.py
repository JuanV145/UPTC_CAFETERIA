"""Security tests: X-Gateway-Secret fail-closed, identity headers, roles, and body.userId."""
from dataclasses import replace

import pytest

from app import security
from tests.conftest import (
    ADMIN_HEADERS,
    ADMIN_ID,
    ANA_HEADERS,
    ANA_ID,
    BOB_HEADERS,
    BOB_ID,
    CAFETERIA_HEADERS,
    GATEWAY_SECRET,
    SERVICE_HEADERS,
    SVC_ORDERS_ID,
    assert_problem_error,
    gateway_headers,
)

PROTECTED_OPERATIONS = [
    ("POST", "/api/v1/payments", {"orderId": "ord-sec-1", "userId": ANA_ID, "amount": 1000}),
    ("GET", f"/api/v1/payments/{ANA_ID}", None),
    ("GET", "/api/v1/wallets/me", None),
    ("POST", f"/api/v1/wallets/{ANA_ID}/top-ups", {"amount": 5000}),
]


@pytest.mark.parametrize("method,path,body", PROTECTED_OPERATIONS)
@pytest.mark.parametrize("secret", [None, "", "wrong-secret", GATEWAY_SECRET + "x", "contrase\xf1a".encode("latin-1")])
def test_missing_or_wrong_gateway_secret_returns_401(client, method, path, body, secret):
    headers = gateway_headers(SVC_ORDERS_ID, "SERVICE", secret=secret)
    assert_problem_error(client.request(method, path, json=body, headers=headers), 401, "UNAUTHORIZED")


def test_fails_closed_when_gateway_secret_is_empty(client, monkeypatch):
    monkeypatch.setattr(security, "settings", replace(security.settings, gateway_shared_secret=""))
    for secret in (None, "", GATEWAY_SECRET):
        res = client.get("/api/v1/wallets/me", headers=gateway_headers(ANA_ID, "CUSTOMER", secret=secret))
        assert_problem_error(res, 401, "UNAUTHORIZED")


def test_gateway_secret_checked_before_body_and_identity(client):
    # Invalid body + invalid role + missing secret must still return 401 UNAUTHORIZED.
    res = client.post(
        "/api/v1/payments",
        json={"bad": "payload"},
        headers=gateway_headers("not-uuid", "HACKER", secret=None),
    )
    assert_problem_error(res, 401, "UNAUTHORIZED")


@pytest.mark.parametrize("bad_user_id", [None, "", "   ", "ana-0001", "not-a-uuid", "12345"])
def test_missing_or_invalid_user_id_returns_401(client, bad_user_id):
    headers = gateway_headers(bad_user_id, "CUSTOMER")
    assert_problem_error(client.get("/api/v1/wallets/me", headers=headers), 401, "UNAUTHORIZED")


@pytest.mark.parametrize("bad_role", [None, "", "   ", "HACKER", "SUPERADMIN", "CLIENT"])
def test_missing_or_invalid_role_returns_401(client, bad_role):
    headers = gateway_headers(ANA_ID, bad_role)
    assert_problem_error(client.get("/api/v1/wallets/me", headers=headers), 401, "UNAUTHORIZED")


@pytest.mark.parametrize("headers", [ANA_HEADERS, ADMIN_HEADERS, CAFETERIA_HEADERS])
def test_non_service_roles_forbidden_on_create_payment(client, headers):
    res = client.post(
        "/api/v1/payments",
        json={"orderId": "ord-forbid-1", "userId": ANA_ID, "amount": 1000},
        headers=headers,
    )
    assert_problem_error(res, 403, "FORBIDDEN")


def test_customer_forbidden_on_create_payment_even_with_incomplete_body(client):
    res = client.post("/api/v1/payments", json={"orderId": "x", "amount": 1}, headers=ANA_HEADERS)
    assert_problem_error(res, 403, "FORBIDDEN")


@pytest.mark.parametrize("headers", [ANA_HEADERS, CAFETERIA_HEADERS, SERVICE_HEADERS])
def test_non_admin_roles_forbidden_on_topup(client, headers):
    res = client.post(f"/api/v1/wallets/{ANA_ID}/top-ups", json={"amount": 1000}, headers=headers)
    assert_problem_error(res, 403, "FORBIDDEN")


@pytest.mark.parametrize("headers", [ADMIN_HEADERS, CAFETERIA_HEADERS, SERVICE_HEADERS])
def test_non_customer_roles_forbidden_on_wallet_me(client, headers):
    res = client.get("/api/v1/wallets/me", headers=headers)
    assert_problem_error(res, 403, "FORBIDDEN")


@pytest.mark.parametrize("headers", [CAFETERIA_HEADERS, SERVICE_HEADERS])
def test_cafeteria_and_service_forbidden_on_get_payment(client, headers):
    res = client.get(f"/api/v1/payments/{ANA_ID}", headers=headers)
    assert_problem_error(res, 403, "FORBIDDEN")


def test_customer_cannot_read_another_customers_payment(client):
    created = client.post(
        "/api/v1/payments",
        json={"orderId": "ord-owner-1", "userId": ANA_ID, "amount": 5000},
        headers=SERVICE_HEADERS,
    )
    assert created.status_code == 201
    payment_id = created.json()["id"]

    # Bob is a valid CUSTOMER, but does not own Ana's payment -> 403 FORBIDDEN.
    assert_problem_error(client.get(f"/api/v1/payments/{payment_id}", headers=BOB_HEADERS), 403, "FORBIDDEN")


def test_create_payment_debits_body_user_id_never_x_user_id(client):
    # X-User-ID belongs to svc-orders (SVC_ORDERS_ID), while body.userId belongs to Bob (BOB_ID).
    res = client.post(
        "/api/v1/payments",
        json={"orderId": "ord-svc-body-1", "userId": BOB_ID, "amount": 12000},
        headers=gateway_headers(SVC_ORDERS_ID, "SERVICE"),
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["userId"] == BOB_ID
    assert body["remainingBalance"] == 38000

    # Bob's wallet was debited; svc-orders was NOT debited.
    bob_wallet = client.get("/api/v1/wallets/me", headers=BOB_HEADERS).json()
    assert bob_wallet["balance"] == 38000
    svc_as_customer = client.get("/api/v1/wallets/me", headers=gateway_headers(SVC_ORDERS_ID, "CUSTOMER")).json()
    assert svc_as_customer["balance"] == 50000


@pytest.mark.parametrize("path", ["/health", "/openapi.yaml", "/docs", "/redoc", "/openapi.json"])
def test_public_endpoints_do_not_require_gateway_secret(client, path):
    res = client.get(path)
    assert res.status_code == 200


def test_settings_repr_hides_secrets():
    assert GATEWAY_SECRET not in repr(security.settings)
    assert "payments:payments" not in repr(security.settings)
    assert ADMIN_ID != SVC_ORDERS_ID
