"""Functional, isolation, filtering, idempotency, and validation tests for /api/v1/notifications."""
from datetime import datetime, timedelta, timezone
import uuid

from app import service
from tests.conftest import (
    ANA_HEADERS,
    ANA_ID,
    BOB_HEADERS,
    BOB_ID,
    ORDER_ID,
    SERVICE_HEADERS,
    assert_problem_error,
    gateway_headers,
    validate_contract_schema,
)


def test_ana_scenario_order_paid_and_order_ready_newest_first(client, create_notification):
    paid_resp = create_notification(user_id=ANA_ID, order_id=ORDER_ID, notif_type="ORDER_PAID")
    assert paid_resp.status_code == 201, paid_resp.text
    paid_body = paid_resp.json()
    assert paid_resp.headers["Location"] == f"/api/v1/notifications/{paid_body['id']}"
    assert paid_body["userId"] == ANA_ID
    assert paid_body["orderId"] == ORDER_ID
    assert paid_body["type"] == "ORDER_PAID"
    assert ORDER_ID in paid_body["message"]
    assert "paid" in paid_body["message"].lower()
    assert paid_body["isRead"] is False
    assert paid_body["readAt"] is None
    validate_contract_schema(paid_body, "Notification")

    ready_resp = create_notification(user_id=ANA_ID, order_id=ORDER_ID, notif_type="ORDER_READY")
    assert ready_resp.status_code == 201, ready_resp.text
    ready_body = ready_resp.json()
    assert ready_resp.headers["Location"] == f"/api/v1/notifications/{ready_body['id']}"
    assert ready_body["type"] == "ORDER_READY"
    assert ORDER_ID in ready_body["message"]
    assert "ready" in ready_body["message"].lower()
    assert ready_body["isRead"] is False
    assert ready_body["readAt"] is None
    validate_contract_schema(ready_body, "Notification")

    list_resp = client.get("/api/v1/notifications", headers=ANA_HEADERS)
    assert list_resp.status_code == 200
    items = list_resp.json()
    assert isinstance(items, list)
    assert len(items) == 2
    assert [item["type"] for item in items] == ["ORDER_READY", "ORDER_PAID"]
    assert [item["id"] for item in items] == [ready_body["id"], paid_body["id"]]
    for item in items:
        validate_contract_schema(item, "Notification")


def test_empty_notifications_returns_direct_empty_array(client):
    resp = client.get("/api/v1/notifications", headers=ANA_HEADERS)
    assert resp.status_code == 200
    assert resp.json() == []


def test_user_isolation_list_and_mark_as_read(client, create_notification):
    ana_notif = create_notification(user_id=ANA_ID, order_id=ORDER_ID, notif_type="ORDER_PAID").json()
    bob_order = str(uuid.uuid4())
    bob_notif = create_notification(user_id=BOB_ID, order_id=bob_order, notif_type="ORDER_READY").json()

    ana_items = client.get("/api/v1/notifications", headers=ANA_HEADERS).json()
    assert [n["id"] for n in ana_items] == [ana_notif["id"]]

    bob_items = client.get("/api/v1/notifications", headers=BOB_HEADERS).json()
    assert [n["id"] for n in bob_items] == [bob_notif["id"]]

    # Bob cannot mark Ana's notification as read -> 403 FORBIDDEN
    forbidden_resp = client.patch(f"/api/v1/notifications/{ana_notif['id']}/read", headers=BOB_HEADERS)
    assert_problem_error(forbidden_resp, 403, "FORBIDDEN")

    # Ana's notification stays unread
    ana_after = client.get("/api/v1/notifications", headers=ANA_HEADERS).json()
    assert ana_after[0]["isRead"] is False
    assert ana_after[0]["readAt"] is None


def test_is_read_filter_and_idempotent_patch_preserves_read_at(client, create_notification, monkeypatch):
    t0 = datetime(2026, 11, 30, 12, 0, 0, tzinfo=timezone.utc)
    t1 = t0 + timedelta(minutes=5)

    n1 = create_notification(user_id=ANA_ID, order_id="ord-1", notif_type="ORDER_PAID").json()
    n2 = create_notification(user_id=ANA_ID, order_id="ord-2", notif_type="ORDER_READY").json()

    assert len(client.get("/api/v1/notifications", params={"isRead": "false"}, headers=ANA_HEADERS).json()) == 2
    assert client.get("/api/v1/notifications", params={"isRead": "true"}, headers=ANA_HEADERS).json() == []

    # Mark first notification as read at t0
    monkeypatch.setattr(service, "utcnow", lambda: t0)
    first_patch = client.patch(f"/api/v1/notifications/{n1['id']}/read", headers=ANA_HEADERS)
    assert first_patch.status_code == 200
    first_body = first_patch.json()
    assert first_body["isRead"] is True
    assert first_body["readAt"] == "2026-11-30T12:00:00Z"
    validate_contract_schema(first_body, "Notification")

    # Filters reflect updated read state
    unread = client.get("/api/v1/notifications", params={"isRead": "false"}, headers=ANA_HEADERS).json()
    read = client.get("/api/v1/notifications", params={"isRead": "true"}, headers=ANA_HEADERS).json()
    assert [n["id"] for n in unread] == [n2["id"]]
    assert [n["id"] for n in read] == [n1["id"]]

    # Second PATCH at t1 must be idempotent and preserve original readAt (t0)
    monkeypatch.setattr(service, "utcnow", lambda: t1)
    second_patch = client.patch(f"/api/v1/notifications/{n1['id']}/read", headers=ANA_HEADERS)
    assert second_patch.status_code == 200
    second_body = second_patch.json()
    assert second_body["isRead"] is True
    assert second_body["readAt"] == "2026-11-30T12:00:00Z"
    assert second_body == first_body


def test_mark_nonexistent_notification_returns_404(client):
    missing_id = str(uuid.uuid4())
    resp = client.patch(f"/api/v1/notifications/{missing_id}/read", headers=ANA_HEADERS)
    assert_problem_error(resp, 404, "NOTIFICATION_NOT_FOUND")


def test_validation_errors_return_400(client):
    # Invalid type
    r1 = client.post(
        "/api/v1/notifications",
        json={"userId": ANA_ID, "orderId": ORDER_ID, "type": "ORDER_CANCELLED"},
        headers=SERVICE_HEADERS,
    )
    body1 = assert_problem_error(r1, 400, "VALIDATION_ERROR")
    assert body1["details"][0]["field"] == "type"

    # Extra unexpected field (extra="forbid")
    r2 = client.post(
        "/api/v1/notifications",
        json={"userId": ANA_ID, "orderId": ORDER_ID, "type": "ORDER_PAID", "extraField": "forbidden"},
        headers=SERVICE_HEADERS,
    )
    body2 = assert_problem_error(r2, 400, "VALIDATION_ERROR")
    assert body2["details"][0]["field"] == "extraField"

    # Blank userId / missing orderId
    r3 = client.post(
        "/api/v1/notifications",
        json={"userId": "   ", "type": "ORDER_PAID"},
        headers=SERVICE_HEADERS,
    )
    assert_problem_error(r3, 400, "VALIDATION_ERROR")

    # Malformed JSON body
    r4 = client.post(
        "/api/v1/notifications",
        content=b"{not-valid-json",
        headers={**SERVICE_HEADERS, "Content-Type": "application/json"},
    )
    assert_problem_error(r4, 400, "VALIDATION_ERROR")

    # Malformed isRead query values
    for bad_is_read in ("invalid", "maybe", "1", "0", "yes", ""):
        r5 = client.get("/api/v1/notifications", params={"isRead": bad_is_read}, headers=ANA_HEADERS)
        body5 = assert_problem_error(r5, 400, "VALIDATION_ERROR")
        assert body5["details"][0]["field"] == "isRead"

    # Invalid notificationId path UUID
    r6 = client.patch("/api/v1/notifications/not-a-uuid/read", headers=ANA_HEADERS)
    assert_problem_error(r6, 400, "VALIDATION_ERROR")

    # NUL byte in userId or orderId rejected with 400 before hitting PostgreSQL
    r7 = client.post(
        "/api/v1/notifications",
        json={"userId": ANA_ID, "orderId": "ord-\x00-bad", "type": "ORDER_PAID"},
        headers=SERVICE_HEADERS,
    )
    assert_problem_error(r7, 400, "VALIDATION_ERROR")


def test_method_not_allowed_includes_allow_header(client):
    resp = client.delete("/health")
    assert_problem_error(resp, 405, "METHOD_NOT_ALLOWED")
    assert "GET" in resp.headers.get("Allow", "")

    opt_resp = client.options("/api/v1/notifications", headers=ANA_HEADERS)
    assert_problem_error(opt_resp, 405, "METHOD_NOT_ALLOWED")
    allowed = {m.strip() for m in opt_resp.headers.get("Allow", "").split(",") if m.strip()}
    assert {"GET", "POST"} <= allowed


def test_post_uses_body_user_id_not_header_x_user_id(client):
    service_actor_id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
    target_customer_id = ANA_ID
    headers = gateway_headers(service_actor_id, "SERVICE")

    resp = client.post(
        "/api/v1/notifications",
        json={"userId": target_customer_id, "orderId": ORDER_ID, "type": "ORDER_PAID"},
        headers=headers,
    )
    assert resp.status_code == 201
    created = resp.json()
    assert created["userId"] == target_customer_id
    assert created["userId"] != service_actor_id

    # Caller acting as CUSTOMER with service_actor_id sees nothing
    assert client.get("/api/v1/notifications", headers=gateway_headers(service_actor_id, "CUSTOMER")).json() == []
    # Target customer (ANA) receives the notification
    ana_items = client.get("/api/v1/notifications", headers=ANA_HEADERS).json()
    assert [item["id"] for item in ana_items] == [created["id"]]


def test_uppercase_uuid_is_normalized_across_post_and_get(client):
    upper_ana_id = ANA_ID.upper()
    resp = client.post(
        "/api/v1/notifications",
        json={"userId": upper_ana_id, "orderId": ORDER_ID, "type": "ORDER_READY"},
        headers=SERVICE_HEADERS,
    )
    assert resp.status_code == 201
    assert resp.json()["userId"] == ANA_ID

    listed = client.get("/api/v1/notifications", headers=gateway_headers(upper_ana_id, "CUSTOMER"))
    assert listed.status_code == 200
    assert len(listed.json()) == 1
    assert listed.json()[0]["userId"] == ANA_ID

