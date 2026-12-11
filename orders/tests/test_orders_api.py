"""API tests of the Orders Service, including the acceptance scenario
"Ana's lunch", its negative cases, and the resilience test."""
from tests.conftest import (
    ADMIN,
    ANA,
    BOB,
    CAFETERIA,
    EXPENSIVE_ID,
    JUICE_ID,
    LUNCH_ID,
    SOLD_OUT_ID,
    UNKNOWN_ID,
    gateway_headers,
)

ERROR_KEYS = {"timestamp", "status", "error", "code", "message", "path", "correlationId", "details"}


def assert_error(response, status, code):
    assert response.status_code == status, response.text
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert set(body) == ERROR_KEYS
    assert body["status"] == status
    assert body["code"] == code
    assert body["correlationId"] == response.headers["X-Correlation-ID"]
    return body


# --------------------------------------------------------------------- health

def test_health_is_up(client):
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "UP" and body["service"] == "orders-service"
    assert "X-Correlation-ID" in response.headers


def test_correlation_id_is_echoed(client):
    cid = "8af32b6c-760f-42d3-a120-9c386683ca2e"
    response = client.get("/api/v1/orders", headers={**ANA, "X-Correlation-ID": cid})
    assert response.headers["X-Correlation-ID"] == cid


def test_contract_is_served_as_openapi(client):
    spec = client.get("/openapi.json").json()
    assert spec["info"]["title"] == "University Cafeteria Orders Service API"
    assert "/api/v1/orders/{orderId}/pay" in spec["paths"]


# --------------------------------------------------- acceptance: Ana's lunch

def test_ana_lunch_full_flow(client, create_order, fakes):
    # 4. Ana creates an order with one lunch and one juice -> 201, CREATED, 16000
    created = create_order()
    assert created.status_code == 201, created.text
    order = created.json()
    assert order["status"] == "CREATED"
    assert order["total"] == 16000
    assert order["paymentId"] is None
    assert created.headers["Location"] == f"/api/v1/orders/{order['id']}"
    assert [(i["productName"], i["unitPrice"], i["subtotal"]) for i in order["items"]] == [
        ("Executive lunch", 12000, 12000),
        ("Natural juice", 4000, 4000),
    ]
    order_id = order["id"]

    # 5. Ana pays -> PAID, balance 34000, ORDER_PAID notification
    paid = client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA)
    assert paid.status_code == 200, paid.text
    assert paid.json()["status"] == "PAID"
    assert paid.json()["paymentId"]
    assert fakes["payments"].wallets["ana-0001"] == 34000
    assert fakes["notifications"].sent == [("ana-0001", order_id, "ORDER_PAID")]

    # 6. Cafeteria -> IN_PREPARATION -> READY (ORDER_READY notification)
    for status in ("IN_PREPARATION", "READY"):
        r = client.patch(f"/api/v1/orders/{order_id}/status", json={"status": status}, headers=CAFETERIA)
        assert r.status_code == 200, r.text
        assert r.json()["status"] == status
    assert [n[2] for n in fakes["notifications"].sent] == ["ORDER_PAID", "ORDER_READY"]

    # 8. Cafeteria -> DELIVERED -> 200
    r = client.patch(f"/api/v1/orders/{order_id}/status", json={"status": "DELIVERED"}, headers=CAFETERIA)
    assert r.status_code == 200
    assert r.json()["status"] == "DELIVERED"

    # HU09: Ana sees her order history
    mine = client.get("/api/v1/orders", headers=ANA).json()
    assert [o["id"] for o in mine] == [order_id]


# ------------------------------------------------------------ negative cases

def test_missing_identity_headers_returns_401(client):
    assert_error(client.get("/api/v1/orders"), 401, "UNAUTHORIZED")
    assert_error(client.get("/api/v1/orders", headers=gateway_headers()), 401, "UNAUTHORIZED")


def test_unknown_role_returns_403(client):
    assert_error(client.get("/api/v1/orders", headers=gateway_headers("x", "HACKER")), 403, "FORBIDDEN")


def test_sold_out_product_returns_409(client, create_order):
    r = create_order([{"productId": LUNCH_ID, "quantity": 1}, {"productId": SOLD_OUT_ID, "quantity": 1}])
    body = assert_error(r, 409, "PRODUCT_NOT_AVAILABLE")
    assert body["details"][0]["field"] == "items[1].productId"
    assert client.get("/api/v1/orders", headers=ANA).json() == []


def test_unknown_product_returns_422(client, create_order):
    body = assert_error(create_order([{"productId": UNKNOWN_ID, "quantity": 1}]), 422, "PRODUCT_NOT_FOUND")
    assert body["details"][0]["field"] == "items[0].productId"


def test_insufficient_balance_keeps_order_created(client, create_order, fakes):
    first = create_order()
    client.post(f"/api/v1/orders/{first.json()['id']}/pay", headers=ANA)  # balance now 34000

    expensive = create_order([{"productId": EXPENSIVE_ID, "quantity": 1}]).json()
    assert expensive["total"] == 60000
    r = client.post(f"/api/v1/orders/{expensive['id']}/pay", headers=ANA)
    assert_error(r, 422, "INSUFFICIENT_BALANCE")
    assert client.get(f"/api/v1/orders/{expensive['id']}", headers=ANA).json()["status"] == "CREATED"
    assert fakes["payments"].wallets["ana-0001"] == 34000
    assert [n[2] for n in fakes["notifications"].sent] == ["ORDER_PAID"]


def test_created_to_ready_is_invalid_transition(client, create_order):
    order_id = create_order().json()["id"]
    r = client.patch(f"/api/v1/orders/{order_id}/status", json={"status": "READY"}, headers=CAFETERIA)
    assert_error(r, 409, "INVALID_TRANSITION")


def test_cancel_paid_order_is_invalid_transition(client, create_order):
    order_id = create_order().json()["id"]
    client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA)
    assert_error(client.post(f"/api/v1/orders/{order_id}/cancel", headers=ANA), 409, "INVALID_TRANSITION")


def test_pay_twice_is_invalid_transition_and_charges_once(client, create_order, fakes):
    order_id = create_order().json()["id"]
    assert client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA).status_code == 200
    assert_error(client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA), 409, "INVALID_TRANSITION")
    assert fakes["payments"].wallets["ana-0001"] == 34000


def test_cannot_pay_cancelled_order(client, create_order, fakes):
    order_id = create_order().json()["id"]
    r = client.post(f"/api/v1/orders/{order_id}/cancel", headers=ANA)
    assert r.status_code == 200 and r.json()["status"] == "CANCELLED"
    assert_error(client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA), 409, "INVALID_TRANSITION")
    assert fakes["payments"].calls == 0


# ------------------------------------------------------------- resilience

def test_payment_succeeds_when_notifications_is_down(client, create_order, fakes):
    fakes["notifications"].down = True
    order_id = create_order().json()["id"]
    r = client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA)
    assert r.status_code == 200
    assert r.json()["status"] == "PAID"


def test_status_change_succeeds_when_notifications_is_down(client, create_order, fakes):
    order_id = create_order().json()["id"]
    client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA)
    fakes["notifications"].down = True
    client.patch(f"/api/v1/orders/{order_id}/status", json={"status": "IN_PREPARATION"}, headers=CAFETERIA)
    r = client.patch(f"/api/v1/orders/{order_id}/status", json={"status": "READY"}, headers=CAFETERIA)
    assert r.status_code == 200 and r.json()["status"] == "READY"


def test_menu_down_returns_503_and_creates_nothing(client, create_order, fakes):
    fakes["menu"].down = True
    assert_error(create_order(), 503, "MENU_SERVICE_UNAVAILABLE")
    fakes["menu"].down = False
    assert client.get("/api/v1/orders", headers=ANA).json() == []


def test_payments_down_returns_503_and_order_stays_created(client, create_order, fakes):
    order_id = create_order().json()["id"]
    fakes["payments"].down = True
    assert_error(client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA), 503, "PAYMENTS_SERVICE_UNAVAILABLE")
    assert client.get(f"/api/v1/orders/{order_id}", headers=ANA).json()["status"] == "CREATED"
    # When Payments comes back, the same order can be paid without manual work.
    fakes["payments"].down = False
    assert client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA).json()["status"] == "PAID"


# --------------------------------------------------------- roles & visibility

def test_only_customers_create_orders(client, create_order):
    assert_error(create_order(headers=CAFETERIA), 403, "FORBIDDEN")
    assert_error(create_order(headers=ADMIN), 403, "FORBIDDEN")


def test_only_cafeteria_changes_status(client, create_order):
    order_id = create_order().json()["id"]
    client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA)
    for headers in (ANA, ADMIN):
        r = client.patch(f"/api/v1/orders/{order_id}/status", json={"status": "IN_PREPARATION"}, headers=headers)
        assert_error(r, 403, "FORBIDDEN")


def test_customer_cannot_see_or_touch_other_orders(client, create_order):
    order_id = create_order().json()["id"]
    assert_error(client.get(f"/api/v1/orders/{order_id}", headers=BOB), 404, "ORDER_NOT_FOUND")
    assert_error(client.post(f"/api/v1/orders/{order_id}/pay", headers=BOB), 404, "ORDER_NOT_FOUND")
    assert_error(client.post(f"/api/v1/orders/{order_id}/cancel", headers=BOB), 404, "ORDER_NOT_FOUND")
    assert client.get("/api/v1/orders", headers=BOB).json() == []


def test_staff_see_all_orders_and_filter_by_status(client, create_order):
    a = create_order().json()["id"]
    b = create_order(headers=BOB).json()["id"]
    client.post(f"/api/v1/orders/{a}/pay", headers=ANA)
    for staff in (CAFETERIA, ADMIN):
        assert {o["id"] for o in client.get("/api/v1/orders", headers=staff).json()} == {a, b}
        paid = client.get("/api/v1/orders", params={"status": "PAID"}, headers=staff).json()
        assert [o["id"] for o in paid] == [a]
    assert client.get(f"/api/v1/orders/{b}", headers=CAFETERIA).status_code == 200


# ----------------------------------------------------------------- validation

def test_validation_errors_use_common_format(client, create_order):
    body = assert_error(create_order([{"productId": LUNCH_ID, "quantity": 0}]), 400, "VALIDATION_ERROR")
    assert body["details"][0]["field"] == "items[0].quantity"
    assert_error(client.post("/api/v1/orders", json={"items": []}, headers=ANA), 400, "VALIDATION_ERROR")
    assert_error(create_order([{"productId": "not-a-uuid", "quantity": 1}]), 400, "VALIDATION_ERROR")
    dup = [{"productId": LUNCH_ID, "quantity": 1}, {"productId": LUNCH_ID, "quantity": 2}]
    assert_error(create_order(dup), 400, "VALIDATION_ERROR")
    assert_error(client.get("/api/v1/orders/123", headers=ANA), 400, "VALIDATION_ERROR")
    assert_error(client.get("/api/v1/orders", params={"status": "LOST"}, headers=ANA), 400, "VALIDATION_ERROR")


def test_unknown_order_returns_404(client):
    r = client.get("/api/v1/orders/b7e1c0a2-1f3d-4c55-9a8e-2f6d7c1a9b10", headers=CAFETERIA)
    assert_error(r, 404, "ORDER_NOT_FOUND")


def test_quantity_multiplies_subtotal(client, create_order):
    order = create_order([{"productId": JUICE_ID, "quantity": 3}]).json()
    assert order["items"][0]["subtotal"] == 12000 and order["total"] == 12000
