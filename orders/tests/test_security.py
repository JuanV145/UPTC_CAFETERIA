"""Gateway secret, identity headers and correlation id rules."""
import logging
import uuid
from dataclasses import replace

import pytest

from app import security
from tests.conftest import ANA, GATEWAY_SECRET, LUNCH_ID, gateway_headers
from tests.test_orders_api import assert_error

ORDER_URL = "/api/v1/orders/b7e1c0a2-1f3d-4c55-9a8e-2f6d7c1a9b10"
OPERATIONS = [
    ("POST", "/api/v1/orders", {"items": [{"productId": LUNCH_ID, "quantity": 1}]}),
    ("GET", "/api/v1/orders", None),
    ("GET", ORDER_URL, None),
    ("POST", f"{ORDER_URL}/pay", None),
    ("PATCH", f"{ORDER_URL}/status", {"status": "IN_PREPARATION"}),
    ("POST", f"{ORDER_URL}/cancel", None),
]


@pytest.mark.parametrize("method,path,body", OPERATIONS)
@pytest.mark.parametrize("secret", [None, "", "wrong-secret", GATEWAY_SECRET + "x", "contrase\xf1a".encode("latin-1")])
def test_missing_or_wrong_gateway_secret_returns_401(client, method, path, body, secret):
    headers = gateway_headers("ana-0001", "CUSTOMER", secret=secret)
    assert_error(client.request(method, path, json=body, headers=headers), 401, "UNAUTHORIZED")


def test_secret_is_checked_before_identity(client):
    # An unknown role alone would be 403; without the secret nothing else is read.
    headers = gateway_headers("x", "HACKER", secret=None)
    assert_error(client.get("/api/v1/orders", headers=headers), 401, "UNAUTHORIZED")


def test_correct_secret_without_user_id_returns_401(client):
    assert_error(client.get("/api/v1/orders", headers=gateway_headers(role="CUSTOMER")), 401, "UNAUTHORIZED")


def test_correct_secret_without_role_returns_401(client):
    assert_error(client.get("/api/v1/orders", headers=gateway_headers("ana-0001")), 401, "UNAUTHORIZED")


@pytest.mark.parametrize("secret", [None, "", GATEWAY_SECRET])
def test_fails_closed_when_no_secret_is_configured(client, monkeypatch, secret):
    monkeypatch.setattr(security, "settings", replace(security.settings, gateway_shared_secret=""))
    headers = gateway_headers("ana-0001", "CUSTOMER", secret=secret)
    assert_error(client.get("/api/v1/orders", headers=headers), 401, "UNAUTHORIZED")


def test_service_role_is_forbidden(client):
    assert_error(client.get("/api/v1/orders", headers=gateway_headers("svc", "SERVICE")), 403, "FORBIDDEN")


@pytest.mark.parametrize("path", ["/health", "/docs", "/openapi.json"])
def test_public_paths_do_not_need_the_secret(client, path):
    assert client.get(path).status_code == 200


def test_request_log_does_not_contain_the_secret(client, caplog):
    with caplog.at_level(logging.DEBUG):
        assert client.get("/api/v1/orders", headers=ANA).status_code == 200
    assert "GET /api/v1/orders -> 200" in caplog.text
    assert GATEWAY_SECRET not in caplog.text


def test_invalid_correlation_id_is_replaced_by_a_uuid(client):
    response = client.get("/api/v1/orders", headers={**ANA, "X-Correlation-ID": "not-a-uuid"})
    assert response.headers["X-Correlation-ID"] != "not-a-uuid"
    uuid.UUID(response.headers["X-Correlation-ID"])
