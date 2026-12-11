"""HTTP clients and service token, tested with httpx.MockTransport (no real network)."""
import json
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from urllib.parse import parse_qs

import httpx
import pytest

from app import clients, service_token
from app.clients import (
    MenuClient,
    NotificationsClient,
    PaymentsClient,
    ProductNotFoundError,
    get_menu_client,
    get_notifications_client,
    get_payments_client,
)
from app.errors import ApiError
from app.http_client import get_http_client
from app.logging_config import correlation_id_var
from app.main import app
from app.security import CurrentUser, Role
from app.service_token import ServiceTokenError, ServiceTokenProvider
from tests.conftest import ANA, CAFETERIA, LUNCH_ID

GATEWAY = "https://gateway.test"
TOKEN_URL = "https://keycloak.test/realms/cafeteria/protocol/openid-connect/token"
CLIENT_SECRET = "top-secret-value"
CORRELATION_ID = "8af32b6c-760f-42d3-a120-9c386683ca2e"
ORDER_ID = "b7e1c0a2-1f3d-4c55-9a8e-2f6d7c1a9b10"
USER_ID = "3fa85f64-5717-4562-b3fc-2c963f66afa6"
PAYMENT_ID = "5c9d3b7e-8a41-4d0f-9e2b-7a6f1c3d4e55"
USER = CurrentUser(USER_ID, Role.CUSTOMER)

PRODUCT = {"id": LUNCH_ID, "name": "Almuerzo ejecutivo", "price": 12000, "isAvailable": True, "isRetired": False}
PAYMENT = {
    "id": PAYMENT_ID, "orderId": ORDER_ID, "userId": USER_ID, "amount": 16000, "status": "APPROVED",
    "remainingBalance": 34000, "createdAt": "2026-11-19T01:05:48Z",
}


class Server:
    """Fake HTTP server: replays `replies` (the last one repeats) and records the requests.

    A reply is an httpx.Response-like tuple (status, json or text[, headers]) or an exception class.
    """

    def __init__(self, *replies):
        self.replies = list(replies)
        self.requests: list[httpx.Request] = []
        self.http = httpx.Client(transport=httpx.MockTransport(self._handle))

    def _handle(self, request):
        self.requests.append(request)
        reply = self.replies.pop(0) if len(self.replies) > 1 else self.replies[0]
        if isinstance(reply, type):
            raise reply("simulated failure", request=request)
        status, body, *headers = reply
        content = {"text": body} if isinstance(body, str) else {"json": body}
        return httpx.Response(status, headers=headers[0] if headers else None, **content)


class TokenServer(Server):
    """Fake Keycloak: every successful request returns a new token (token-1, token-2, ...)."""

    def __init__(self, *replies, expires_in=300, delay=0.0):
        super().__init__(*replies)
        self.expires_in = expires_in
        self.delay = delay

    def _handle(self, request):
        if self.delay:
            time.sleep(self.delay)
        if self.replies:
            return super()._handle(request)
        self.requests.append(request)
        body = {"access_token": f"token-{len(self.requests)}", "token_type": "Bearer", "expires_in": self.expires_in}
        return httpx.Response(200, json=body)

    def provider(self, clock=time.monotonic):
        return ServiceTokenProvider(TOKEN_URL, "svc-orders", CLIENT_SECRET, self.http, 3, clock)


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def build(client_class, server, keycloak=None, timeout=3):
    return client_class(GATEWAY, timeout, server.http, (keycloak or TokenServer()).provider())


def assert_unavailable(call, code):
    with pytest.raises(ApiError) as error:
        call()
    assert (error.value.status, error.value.code) == (503, code)


@pytest.fixture(autouse=True)
def correlation_id():
    token = correlation_id_var.set(CORRELATION_ID)
    yield
    correlation_id_var.reset(token)


KEYCLOAK_FAILURES = [
    (401, {"error": "unauthorized_client"}),
    (500, "boom"),
    (200, "not json"),
    (200, {"token_type": "Bearer"}),
    (200, {"access_token": "", "expires_in": 300}),
    (200, {"access_token": "abc", "expires_in": None}),
    (200, []),
    httpx.ConnectError,
    httpx.ReadTimeout,
]


# -------------------------------------------------------------- token provider

def test_token_request_is_a_client_credentials_form():
    keycloak = TokenServer()
    assert keycloak.provider().get() == "token-1"
    request = keycloak.requests[0]
    assert (request.method, str(request.url)) == ("POST", TOKEN_URL)
    assert request.headers["content-type"] == "application/x-www-form-urlencoded"
    assert parse_qs(request.content.decode()) == {
        "grant_type": ["client_credentials"], "client_id": ["svc-orders"], "client_secret": [CLIENT_SECRET],
    }


def test_token_is_cached():
    keycloak = TokenServer()
    provider = keycloak.provider()
    assert [provider.get(), provider.get()] == ["token-1", "token-1"]
    assert len(keycloak.requests) == 1


def test_token_is_renewed_30_seconds_before_it_expires():
    keycloak, clock = TokenServer(expires_in=300), Clock()
    provider = keycloak.provider(clock)
    provider.get()
    clock.now += 269
    assert provider.get() == "token-1"
    clock.now += 1  # exactly 30 s left: no longer "more than 30 s"
    assert provider.get() == "token-2"
    clock.now += 1000
    assert provider.get() == "token-3"


def test_20_concurrent_threads_request_one_token():
    keycloak = TokenServer(delay=0.1)
    provider = keycloak.provider()
    start = threading.Barrier(20)

    def get():
        start.wait()
        return provider.get()

    with ThreadPoolExecutor(20) as pool:
        tokens = {f.result() for f in [pool.submit(get) for _ in range(20)]}
    assert tokens == {"token-1"}
    assert len(keycloak.requests) == 1


def test_concurrent_threads_share_one_failure():
    # With Keycloak down, waiting threads must not retry one after another.
    keycloak = TokenServer(httpx.ConnectTimeout, delay=0.3)
    provider = keycloak.provider()
    start = threading.Barrier(5)

    def get():
        start.wait()
        with pytest.raises(ServiceTokenError):
            provider.get()

    with ThreadPoolExecutor(5) as pool:
        for future in [pool.submit(get) for _ in range(5)]:
            future.result()
    assert len(keycloak.requests) == 1
    # A later call does try again.
    with pytest.raises(ServiceTokenError):
        provider.get()
    assert len(keycloak.requests) == 2


def test_invalidate_forces_a_new_token():
    provider = TokenServer().provider()
    provider.get()
    provider.invalidate()
    assert provider.get() == "token-2"


def test_invalidate_keeps_a_token_already_renewed_by_another_thread():
    provider = TokenServer().provider()
    old = provider.get()
    provider.invalidate(old)
    assert provider.get() == "token-2"
    provider.invalidate(old)  # late 401 of a request sent with the old token
    assert provider.get() == "token-2"


@pytest.mark.parametrize("failure", KEYCLOAK_FAILURES)
def test_keycloak_failure_raises_service_token_error(failure):
    with pytest.raises(ServiceTokenError):
        TokenServer(failure).provider().get()


def test_provider_recovers_after_a_failure():
    keycloak = TokenServer((500, "boom"), (200, {"access_token": "ok", "expires_in": 300}))
    provider = keycloak.provider()
    with pytest.raises(ServiceTokenError):
        provider.get()
    assert provider.get() == "ok"


def test_keycloak_error_log_is_truncated(caplog):
    with pytest.raises(ServiceTokenError):
        TokenServer((500, "e" * 1000)).provider().get()
    assert "500" in caplog.text
    assert "e" * 300 in caplog.text and "e" * 301 not in caplog.text


@pytest.mark.parametrize("failure", [
    (401, f"invalid secret {CLIENT_SECRET}"),
    (200, {"access_token": "leaked-token"}),
    (200, {"access_token": "leaked-token", "expires_in": "soon"}),
])
def test_secrets_and_tokens_are_never_logged(failure, caplog):
    with caplog.at_level(logging.DEBUG), pytest.raises(ServiceTokenError) as error:
        TokenServer(failure).provider().get()
    for text in (caplog.text, str(error.value)):
        assert CLIENT_SECRET not in text and "leaked-token" not in text


# ------------------------------------------------------- headers, URL, retries

CALLS = [
    (MenuClient, lambda c: c.get_product(LUNCH_ID, USER), (200, PRODUCT), "GET", f"/api/v1/products/{LUNCH_ID}"),
    (PaymentsClient, lambda c: c.pay(ORDER_ID, USER_ID, 16000), (201, PAYMENT), "POST", "/api/v1/payments"),
    (NotificationsClient, lambda c: c.notify(USER_ID, ORDER_ID, "ORDER_PAID"), (201, {}), "POST",
     "/api/v1/notifications"),
]


@pytest.mark.parametrize("client_class,call,reply,method,path", CALLS)
def test_headers_and_url(client_class, call, reply, method, path):
    server = Server(reply)
    call(build(client_class, server))
    request = server.requests[0]
    assert (request.method, str(request.url)) == (method, GATEWAY + path)
    assert request.headers["Authorization"] == "Bearer token-1"
    assert request.headers["X-Correlation-ID"] == CORRELATION_ID
    assert request.headers["Accept"] == "application/json"
    for name in ("X-User-ID", "X-User-Role", "X-Gateway-Secret"):
        assert name not in request.headers


@pytest.mark.parametrize("client_class,call,reply,method,path", CALLS)
def test_401_renews_the_token_and_retries_once(client_class, call, reply, method, path):
    server, keycloak = Server((401, {}), reply), TokenServer()
    assert call(build(client_class, server, keycloak))
    assert [r.headers["Authorization"] for r in server.requests] == ["Bearer token-1", "Bearer token-2"]
    assert server.requests[0].content == server.requests[1].content
    assert len(keycloak.requests) == 2


@pytest.mark.parametrize("client_class,call,reply,method,path", CALLS)
def test_one_client_reuses_the_token(client_class, call, reply, method, path):
    keycloak = TokenServer()
    client = build(client_class, Server(reply), keycloak)
    call(client), call(client)
    assert len(keycloak.requests) == 1


def test_request_bodies_follow_the_team_c_contracts():
    payments, notifications = Server((201, PAYMENT)), Server((201, {}))
    build(PaymentsClient, payments).pay(ORDER_ID, USER_ID, 16000)
    build(NotificationsClient, notifications).notify(USER_ID, ORDER_ID, "ORDER_READY")
    assert json.loads(payments.requests[0].content) == {"orderId": ORDER_ID, "userId": USER_ID, "amount": 16000}
    assert json.loads(notifications.requests[0].content) == {
        "userId": USER_ID, "orderId": ORDER_ID, "type": "ORDER_READY",
    }


def test_factories_use_settings_and_the_shared_client(monkeypatch):
    monkeypatch.setattr(clients, "settings", replace(
        clients.settings, menu_service_url="http://menu", payments_service_url="http://payments",
        notifications_service_url="http://notifications", http_timeout_seconds=3, notifications_timeout_seconds=2,
    ))
    built = [get_menu_client(), get_payments_client(), get_notifications_client()]
    assert [c.base_url for c in built] == ["http://menu", "http://payments", "http://notifications"]
    assert [c.timeout for c in built] == [3, 3, 2]
    assert all(c.http is get_http_client() for c in built)
    assert all(c.tokens is service_token.get_service_token_provider() for c in built)


# ------------------------------------------------------------------------ Menu

def test_menu_available_product():
    product = build(MenuClient, Server((200, PRODUCT))).get_product(LUNCH_ID, USER)
    assert (product.id, product.name, product.price) == (LUNCH_ID, "Almuerzo ejecutivo", 12000)
    assert product.is_available is True


@pytest.mark.parametrize("change", [{"isAvailable": False}, {"isRetired": True}])
def test_menu_not_available_product(change):
    assert build(MenuClient, Server((200, {**PRODUCT, **change}))).get_product(LUNCH_ID, USER).is_available is False


def test_menu_404_is_product_not_found():
    with pytest.raises(ProductNotFoundError):
        build(MenuClient, Server((404, {"code": "PRODUCT_NOT_FOUND"}))).get_product(LUNCH_ID, USER)


def test_menu_persistent_401_is_503_after_one_retry():
    server = Server((401, {}))
    assert_unavailable(lambda: build(MenuClient, server).get_product(LUNCH_ID, USER), "MENU_SERVICE_UNAVAILABLE")
    assert len(server.requests) == 2


@pytest.mark.parametrize("reply", [
    (500, "boom"), (403, {}), (429, {}), (302, ""), httpx.ReadTimeout, httpx.ConnectError,
    (200, "not json"), (200, []), (200, {"id": LUNCH_ID}), (200, {**PRODUCT, "price": None}),
])
def test_menu_failures_are_503(reply):
    server = Server(reply)
    assert_unavailable(lambda: build(MenuClient, server).get_product(LUNCH_ID, USER), "MENU_SERVICE_UNAVAILABLE")
    assert len(server.requests) == 1


def test_menu_error_log_has_status_and_truncated_body(caplog):
    with pytest.raises(ApiError):
        build(MenuClient, Server((500, "m" * 1000))).get_product(LUNCH_ID, USER)
    assert "500" in caplog.text and "m" * 300 in caplog.text and "m" * 301 not in caplog.text


@pytest.mark.parametrize("failure", KEYCLOAK_FAILURES)
def test_menu_token_failure_is_503(failure):
    server = Server((200, PRODUCT))
    client = build(MenuClient, server, TokenServer(failure))
    assert_unavailable(lambda: client.get_product(LUNCH_ID, USER), "MENU_SERVICE_UNAVAILABLE")
    assert server.requests == []


def test_menu_token_renewal_failure_is_503():
    keycloak = TokenServer((200, {"access_token": "old", "expires_in": 300}), (500, "boom"))
    client = build(MenuClient, Server((401, {})), keycloak)
    assert_unavailable(lambda: client.get_product(LUNCH_ID, USER), "MENU_SERVICE_UNAVAILABLE")


# -------------------------------------------------------------------- Payments

def pay(*replies, keycloak=None):
    return build(PaymentsClient, Server(*replies), keycloak).pay(ORDER_ID, USER_ID, 16000)


@pytest.mark.parametrize("status", [201, 200])  # 200: idempotent retry
def test_payment_approved(status):
    result = pay((status, PAYMENT))
    assert (result.payment_id, result.remaining_balance) == (PAYMENT_ID, 34000)


@pytest.mark.parametrize("reply", [
    (422, {"code": "INSUFFICIENT_BALANCE"}),
    (201, {**PAYMENT, "status": "REJECTED"}),
    (200, {**PAYMENT, "status": "REJECTED"}),
])
def test_payment_rejected_is_insufficient_balance(reply):
    with pytest.raises(ApiError) as error:
        pay(reply)
    assert (error.value.status, error.value.code) == (422, "INSUFFICIENT_BALANCE")


@pytest.mark.parametrize("status", [400, 403, 422, 500, 502])
def test_payment_error_is_503_and_logs_the_body(status, caplog):
    body = {"code": "SOME_ERROR", "message": "explained by Payments"}
    assert_unavailable(lambda: pay((status, body)), "PAYMENTS_SERVICE_UNAVAILABLE")
    errors = [r.getMessage() for r in caplog.records if r.levelname == "ERROR"]
    assert len(errors) == 1
    assert str(status) in errors[0] and "explained by Payments" in errors[0]


def test_payment_error_log_is_truncated(caplog):
    with pytest.raises(ApiError):
        pay((400, "p" * 1000))
    assert "p" * 300 in caplog.text and "p" * 301 not in caplog.text


@pytest.mark.parametrize("body", [
    "not json", [], {}, {**PAYMENT, "status": "PENDING"}, {**PAYMENT, "id": None}, {"id": PAYMENT_ID},
])
def test_payment_unexpected_body_is_503(body):
    assert_unavailable(lambda: pay((201, body)), "PAYMENTS_SERVICE_UNAVAILABLE")


def test_payment_persistent_401_is_503():
    server = Server((401, {}))
    assert_unavailable(
        lambda: build(PaymentsClient, server).pay(ORDER_ID, USER_ID, 16000), "PAYMENTS_SERVICE_UNAVAILABLE"
    )
    assert len(server.requests) == 2


@pytest.mark.parametrize("replies", [(httpx.ReadTimeout,), ((401, {}), httpx.ReadTimeout)])
def test_payment_timeout_is_ambiguous(replies, caplog):
    assert_unavailable(lambda: pay(*replies), "PAYMENTS_SERVICE_UNAVAILABLE")
    errors = [r.getMessage() for r in caplog.records if r.levelname == "ERROR"]
    assert any(
        "AMBIGUOUS_PAYMENT_TIMEOUT" in e and f"order={ORDER_ID}" in e and f"correlationId={CORRELATION_ID}" in e
        for e in errors
    )


def test_payment_network_failure_is_503_but_not_ambiguous(caplog):
    assert_unavailable(lambda: pay(httpx.ConnectError), "PAYMENTS_SERVICE_UNAVAILABLE")
    assert "AMBIGUOUS_PAYMENT_TIMEOUT" not in caplog.text


@pytest.mark.parametrize("failure", KEYCLOAK_FAILURES)
def test_payment_token_failure_is_503_but_not_ambiguous(failure, caplog):
    # The payment request was never sent, so nothing can have been charged.
    assert_unavailable(
        lambda: pay((201, PAYMENT), keycloak=TokenServer(failure)), "PAYMENTS_SERVICE_UNAVAILABLE"
    )
    assert "AMBIGUOUS_PAYMENT_TIMEOUT" not in caplog.text


# --------------------------------------------------------------- Notifications

def notify(*replies, keycloak=None):
    return build(NotificationsClient, Server(*replies), keycloak).notify(USER_ID, ORDER_ID, "ORDER_PAID")


def assert_notification_warning(caplog, cause):
    warnings = [r.getMessage() for r in caplog.records if r.levelname == "WARNING" and "Notification " in r.getMessage()]
    assert len(warnings) == 1
    assert "ORDER_PAID" in warnings[0] and ORDER_ID in warnings[0] and cause in warnings[0]


def test_notification_sent():
    assert notify((201, {})) is True


@pytest.mark.parametrize("reply,cause", [
    ((500, "boom"), "status 500"),
    ((403, {}), "status 403"),
    ((401, {}), "status 401"),
    (httpx.ConnectError, "unreachable"),
    (httpx.ReadTimeout, "timeout"),
    (RuntimeError, "unexpected error"),
])
def test_notification_failure_returns_false(reply, cause, caplog):
    if reply is RuntimeError:
        server = Server((201, {}))
        server.http.close()  # httpx raises RuntimeError, which is not an httpx.HTTPError
        result = build(NotificationsClient, server).notify(USER_ID, ORDER_ID, "ORDER_PAID")
    else:
        result = notify(reply)
    assert result is False
    assert_notification_warning(caplog, cause)


@pytest.mark.parametrize("failure", KEYCLOAK_FAILURES)
def test_notification_token_failure_returns_false(failure, caplog):
    assert notify((201, {}), keycloak=TokenServer(failure)) is False
    assert_notification_warning(caplog, "service token not available")


def test_notification_uses_its_own_timeout(monkeypatch):
    monkeypatch.setattr(clients, "settings", replace(
        clients.settings, http_timeout_seconds=3, notifications_timeout_seconds=1.5,
    ))
    server = Server((201, {}))
    monkeypatch.setattr(clients, "get_http_client", lambda: server.http)
    monkeypatch.setattr(clients, "get_service_token_provider", lambda: TokenServer().provider())
    assert get_notifications_client().notify(USER_ID, ORDER_ID, "ORDER_PAID") is True
    assert set(server.requests[0].extensions["timeout"].values()) == {1.5}


# ------------------------------------------------- gateway rate limit (429)

RATE_LIMITED = (429, {"status": 429, "code": "RATE_LIMITED"}, {"Retry-After": "37"})
RATE_LIMITED_CALLS = [
    (MenuClient, lambda c: c.get_product(LUNCH_ID, USER), f"GET {GATEWAY}/api/v1/products/{LUNCH_ID}",
     "MENU_SERVICE_UNAVAILABLE"),
    (PaymentsClient, lambda c: c.pay(ORDER_ID, USER_ID, 16000), f"POST {GATEWAY}/api/v1/payments",
     "PAYMENTS_SERVICE_UNAVAILABLE"),
]


def error_logs(caplog):
    return [r.getMessage() for r in caplog.records if r.levelname == "ERROR"]


@pytest.mark.parametrize("client_class,call,target,code", RATE_LIMITED_CALLS)
def test_rate_limit_is_503_without_retry(client_class, call, target, code, caplog):
    server, keycloak = Server(RATE_LIMITED), TokenServer()
    assert_unavailable(lambda: call(build(client_class, server, keycloak)), code)
    assert error_logs(caplog) == [f"GATEWAY_RATE_LIMITED {target} retryAfter=37 correlationId={CORRELATION_ID}"]
    assert len(server.requests) == len(keycloak.requests) == 1


@pytest.mark.parametrize("client_class,call,target,code", RATE_LIMITED_CALLS)
def test_rate_limit_without_retry_after(client_class, call, target, code, caplog):
    assert_unavailable(lambda: call(build(client_class, Server((429, "slow down")))), code)
    assert error_logs(caplog) == [
        f"GATEWAY_RATE_LIMITED {target} retryAfter=not sent correlationId={CORRELATION_ID}"
    ]


@pytest.mark.parametrize("client_class,call,target,code", RATE_LIMITED_CALLS)
def test_rate_limit_on_the_retry_after_a_401(client_class, call, target, code, caplog):
    server = Server((401, {}), RATE_LIMITED)
    assert_unavailable(lambda: call(build(client_class, server)), code)
    assert len(server.requests) == 2
    assert len(error_logs(caplog)) == 1 and "GATEWAY_RATE_LIMITED" in error_logs(caplog)[0]


def test_payment_rate_limit_is_not_ambiguous_and_the_order_stays_payable(client, create_order, caplog):
    payments = build(PaymentsClient, Server(RATE_LIMITED, (201, PAYMENT)))
    app.dependency_overrides[get_payments_client] = lambda: payments
    order_id = create_order().json()["id"]
    first = client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA)
    assert (first.status_code, first.json()["code"]) == (503, "PAYMENTS_SERVICE_UNAVAILABLE")
    assert "GATEWAY_RATE_LIMITED" in caplog.text and "AMBIGUOUS_PAYMENT_TIMEOUT" not in caplog.text
    assert client.get(f"/api/v1/orders/{order_id}", headers=ANA).json()["status"] == "CREATED"
    assert client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA).json()["status"] == "PAID"


def test_notification_rate_limit_is_best_effort(caplog):
    server = Server(RATE_LIMITED)
    assert build(NotificationsClient, server).notify(USER_ID, ORDER_ID, "ORDER_PAID") is False
    assert_notification_warning(caplog, "GATEWAY_RATE_LIMITED: status 429, retryAfter=37")
    assert len(server.requests) == 1 and error_logs(caplog) == []


# ------------------------------------------------- end-to-end resilience (API)

BROKEN_NOTIFICATIONS = {
    "notifications-unreachable": lambda: build(NotificationsClient, Server(httpx.ConnectError)),
    "notifications-timeout": lambda: build(NotificationsClient, Server(httpx.ReadTimeout)),
    "keycloak-down": lambda: build(NotificationsClient, Server((201, {})), TokenServer(httpx.ConnectError)),
}


@pytest.fixture(params=list(BROKEN_NOTIFICATIONS))
def broken_notifications(request, client):
    broken = BROKEN_NOTIFICATIONS[request.param]()
    app.dependency_overrides[get_notifications_client] = lambda: broken


def warned(caplog, notification_type, order_id):
    return any(
        r.levelname == "WARNING" and notification_type in r.getMessage() and order_id in r.getMessage()
        for r in caplog.records
    )


def test_pay_succeeds_with_the_real_client_broken(client, create_order, broken_notifications, caplog):
    order_id = create_order().json()["id"]
    response = client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA)
    assert response.status_code == 200 and response.json()["status"] == "PAID"
    assert client.get(f"/api/v1/orders/{order_id}", headers=ANA).json()["status"] == "PAID"
    assert warned(caplog, "ORDER_PAID", order_id)


def test_ready_succeeds_with_the_real_client_broken(client, create_order, broken_notifications, caplog):
    order_id = create_order().json()["id"]
    client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA)
    for status in ("IN_PREPARATION", "READY"):
        response = client.patch(f"/api/v1/orders/{order_id}/status", json={"status": status}, headers=CAFETERIA)
        assert response.status_code == 200 and response.json()["status"] == status
    assert warned(caplog, "ORDER_READY", order_id)


def test_ambiguous_timeout_keeps_the_order_payable(client, create_order):
    server = Server(httpx.ReadTimeout, (200, PAYMENT))
    payments = build(PaymentsClient, server)
    app.dependency_overrides[get_payments_client] = lambda: payments
    order_id = create_order().json()["id"]
    first = client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA)
    assert (first.status_code, first.json()["code"]) == (503, "PAYMENTS_SERVICE_UNAVAILABLE")
    assert client.get(f"/api/v1/orders/{order_id}", headers=ANA).json()["status"] == "CREATED"
    second = client.post(f"/api/v1/orders/{order_id}/pay", headers=ANA)
    assert second.status_code == 200 and second.json()["paymentId"] == PAYMENT_ID


def test_correlation_id_of_the_request_reaches_the_gateway(client, create_order):
    server = Server((200, PRODUCT))
    menu = build(MenuClient, server)
    app.dependency_overrides[get_menu_client] = lambda: menu
    headers = {**ANA, "X-Correlation-ID": "11111111-2222-4333-8444-555555555555"}
    assert create_order([{"productId": LUNCH_ID, "quantity": 1}], headers=headers).status_code == 201
    assert server.requests[0].headers["X-Correlation-ID"] == headers["X-Correlation-ID"]
