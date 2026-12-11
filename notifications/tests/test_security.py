"""Gateway secret, identity validation, RBAC, and public route security tests."""
import json
from dataclasses import replace

import pytest

from app import security
from tests.conftest import (
    ADMIN_HEADERS,
    ANA_HEADERS,
    ANA_ID,
    CAFETERIA_HEADERS,
    GATEWAY_SECRET,
    ORDER_ID,
    SERVICE_HEADERS,
    assert_problem_error,
    gateway_headers,
)

SAMPLE_NOTIF_ID = "7a2c9e14-6d58-4b03-a1f7-9c4e8d2b5a61"

PROTECTED_OPERATIONS = [
    ("POST", "/api/v1/notifications", {"userId": ANA_ID, "orderId": ORDER_ID, "type": "ORDER_PAID"}),
    ("GET", "/api/v1/notifications", None),
    ("PATCH", f"/api/v1/notifications/{SAMPLE_NOTIF_ID}/read", None),
]


@pytest.mark.parametrize("method,path,body", PROTECTED_OPERATIONS)
@pytest.mark.parametrize(
    "secret",
    [None, "", "wrong-secret", GATEWAY_SECRET + "x", "secreto-\xf1".encode("latin-1")],
)
def test_missing_or_wrong_gateway_secret_returns_401(client, method, path, body, secret):
    headers = gateway_headers(ANA_ID, "SERVICE" if method == "POST" else "CUSTOMER", secret=secret)
    resp = client.request(method, path, json=body, headers=headers)
    assert_problem_error(resp, 401, "UNAUTHORIZED")


def test_fails_closed_when_configured_secret_is_empty(client, monkeypatch):
    monkeypatch.setattr(security, "settings", replace(security.settings, gateway_shared_secret=""))
    for secret in (None, "", GATEWAY_SECRET):
        resp = client.get("/api/v1/notifications", headers=gateway_headers(ANA_ID, "CUSTOMER", secret=secret))
        assert_problem_error(resp, 401, "UNAUTHORIZED")


def test_secret_checked_before_identity_and_path_validation(client):
    # Invalid role + invalid path UUID, but missing secret -> must return 401 UNAUTHORIZED
    resp = client.patch(
        "/api/v1/notifications/not-a-uuid/read",
        headers=gateway_headers("not-a-uuid", "HACKER", secret=None),
    )
    assert_problem_error(resp, 401, "UNAUTHORIZED")


@pytest.mark.parametrize("bad_user_id", [None, "", "   ", "ana-0001", "not-a-uuid", "12345"])
def test_missing_or_non_uuid_user_id_returns_401(client, bad_user_id):
    resp = client.get("/api/v1/notifications", headers=gateway_headers(bad_user_id, "CUSTOMER"))
    assert_problem_error(resp, 401, "UNAUTHORIZED")


@pytest.mark.parametrize("bad_role", [None, "", "   ", "HACKER", "GUEST", "SUPERUSER"])
def test_missing_or_invalid_role_returns_401(client, bad_role):
    resp = client.get("/api/v1/notifications", headers=gateway_headers(ANA_ID, bad_role))
    assert_problem_error(resp, 401, "UNAUTHORIZED")


@pytest.mark.parametrize("headers", [ANA_HEADERS, CAFETERIA_HEADERS, ADMIN_HEADERS])
def test_only_service_role_can_post_notifications(client, headers):
    resp = client.post(
        "/api/v1/notifications",
        json={"userId": ANA_ID, "orderId": ORDER_ID, "type": "ORDER_PAID"},
        headers=headers,
    )
    assert_problem_error(resp, 403, "FORBIDDEN")


@pytest.mark.parametrize("headers", [SERVICE_HEADERS, CAFETERIA_HEADERS, ADMIN_HEADERS])
def test_only_customer_role_can_list_notifications(client, headers):
    resp = client.get("/api/v1/notifications", headers=headers)
    assert_problem_error(resp, 403, "FORBIDDEN")


@pytest.mark.parametrize("headers", [SERVICE_HEADERS, CAFETERIA_HEADERS, ADMIN_HEADERS])
def test_only_customer_role_can_mark_as_read(client, headers):
    resp = client.patch(f"/api/v1/notifications/{SAMPLE_NOTIF_ID}/read", headers=headers)
    assert_problem_error(resp, 403, "FORBIDDEN")


@pytest.mark.parametrize("path", ["/health", "/openapi.yaml", "/docs", "/redoc", "/openapi.json"])
def test_public_endpoints_do_not_require_gateway_secret(client, path):
    resp = client.get(path)
    assert resp.status_code == 200


def test_secret_never_appears_in_stdout_logs_or_settings_repr(client, capsys):
    resp = client.get("/api/v1/notifications", headers=ANA_HEADERS)
    assert resp.status_code == 200
    out = capsys.readouterr().out
    assert GATEWAY_SECRET not in out
    assert GATEWAY_SECRET not in repr(security.settings)
    # Ensure every line emitted to stdout is valid JSON
    lines = [line for line in out.strip().splitlines() if line.strip()]
    assert lines
    for line in lines:
        json.loads(line)
