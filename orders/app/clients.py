"""HTTP clients for the services that Orders depends on.

- Menu: required to create an order. If it is down -> 503 MENU_SERVICE_UNAVAILABLE.
- Payments: required to pay. If it is down -> 503 PAYMENTS_SERVICE_UNAVAILABLE.
  The payment call is idempotent by orderId (Payments contract), so a retry
  never charges twice.
- Notifications: best effort. A failure is logged and never blocks the
  payment or the status change (resilience test).

Every call goes through the API Gateway with the SERVICE token of svc-orders and
propagates X-Correlation-ID so a request can be traced in all logs (ADR003).
"""
import logging
from dataclasses import dataclass

import httpx

from app.config import settings
from app.errors import ApiError
from app.http_client import body_snippet, get_http_client
from app.logging_config import correlation_id_var
from app.security import CurrentUser
from app.service_token import ServiceTokenError, ServiceTokenProvider, get_service_token_provider

log = logging.getLogger("app.clients")

CALL_ERRORS = (httpx.HTTPError, httpx.InvalidURL, ServiceTokenError)


@dataclass(frozen=True)
class MenuProduct:
    id: str
    name: str
    price: int
    is_available: bool


@dataclass(frozen=True)
class PaymentResult:
    payment_id: str
    remaining_balance: int | None


class ProductNotFoundError(Exception):
    """The product does not exist or was retired in the Menu Service."""


def _headers(token: str) -> dict[str, str]:
    # X-User-ID / X-User-Role are not sent: the gateway discards them and sets
    # the identity of the service account.
    return {
        "Authorization": f"Bearer {token}",
        "X-Correlation-ID": correlation_id_var.get(),
        "Accept": "application/json",
    }


def menu_unavailable() -> ApiError:
    return ApiError(503, "MENU_SERVICE_UNAVAILABLE", "The Menu Service is not available. Try again later.")


def payments_unavailable() -> ApiError:
    return ApiError(503, "PAYMENTS_SERVICE_UNAVAILABLE", "The Payments Service is not available. Try again later.")


def insufficient_balance() -> ApiError:
    return ApiError(422, "INSUFFICIENT_BALANCE", "The wallet balance is not enough to pay the order.")


def _retry_after(response: httpx.Response) -> str:
    return response.headers.get("Retry-After") or "not sent"


def _log_rate_limited(method: str, url: str, response: httpx.Response) -> None:
    # Every service call leaves from one IP, so they share the gateway rate limit.
    # There is no automatic retry: it would only use up more of the limit (ADR002).
    log.error(
        "GATEWAY_RATE_LIMITED %s %s retryAfter=%s correlationId=%s",
        method, url, _retry_after(response), correlation_id_var.get(),
    )


class _GatewayClient:
    def __init__(self, base_url: str, timeout: float, http: httpx.Client, tokens: ServiceTokenProvider):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.http = http
        self.tokens = tokens

    def _send(self, method: str, url: str, json: dict | None = None) -> httpx.Response:
        """Sends the request; on 401 renews the token and retries exactly once."""
        token = self.tokens.get()
        response = self._send_once(method, url, json, token)
        if response.status_code == 401:
            log.warning("%s %s -> 401; renewing the service token and retrying once", method, url)
            self.tokens.invalidate(token)
            response = self._send_once(method, url, json, self.tokens.get())
        return response

    def _send_once(self, method: str, url: str, json: dict | None, token: str) -> httpx.Response:
        return self.http.request(method, url, json=json, headers=_headers(token), timeout=self.timeout)


class MenuClient(_GatewayClient):
    def get_product(self, product_id: str, user: CurrentUser) -> MenuProduct:
        url = f"{self.base_url}/api/v1/products/{product_id}"
        try:
            response = self._send("GET", url)
        except CALL_ERRORS as exc:
            log.error("Menu Service call failed: GET %s -> %s: %s", url, type(exc).__name__, exc)
            raise menu_unavailable() from exc

        if response.status_code == 429:
            _log_rate_limited("GET", url, response)
            raise menu_unavailable()
        if response.status_code == 404:
            raise ProductNotFoundError(product_id)
        if response.status_code != 200:
            log.error("Menu Service returned %s for GET %s: %s", response.status_code, url, body_snippet(response))
            raise menu_unavailable()
        try:
            data = response.json()
            return MenuProduct(
                id=str(data["id"]),
                name=str(data["name"]),
                price=int(data["price"]),
                is_available=bool(data["isAvailable"]) and not bool(data.get("isRetired", False)),
            )
        except (ValueError, KeyError, TypeError) as exc:
            log.error(
                "Menu Service returned %s with an unexpected body for GET %s (%s): %s",
                response.status_code, url, type(exc).__name__, body_snippet(response),
            )
            raise menu_unavailable() from exc


class PaymentsClient(_GatewayClient):
    def pay(self, order_id: str, user_id: str, amount: int) -> PaymentResult:
        url = f"{self.base_url}/api/v1/payments"
        body = {"orderId": order_id, "userId": user_id, "amount": amount}
        try:
            response = self._send("POST", url, json=body)
        except httpx.TimeoutException as exc:
            # Payments may have charged the wallet before the timeout. The order stays
            # CREATED and paying again is safe (idempotent by orderId). See ADR002.
            log.error(
                "AMBIGUOUS_PAYMENT_TIMEOUT order=%s correlationId=%s (%s, timeout %s s)",
                order_id, correlation_id_var.get(), type(exc).__name__, self.timeout,
            )
            raise payments_unavailable() from exc
        except CALL_ERRORS as exc:
            log.error("Payments Service call failed: POST %s -> %s: %s", url, type(exc).__name__, exc)
            raise payments_unavailable() from exc

        if response.status_code == 429:
            # Not ambiguous: the gateway did not forward the request, nothing was charged.
            _log_rate_limited("POST", url, response)
            raise payments_unavailable()
        try:
            data = response.json()
        except ValueError:
            data = None
        if not isinstance(data, dict):
            data = {}

        if response.status_code in (200, 201):
            if data.get("status") == "APPROVED" and data.get("id"):
                return PaymentResult(payment_id=str(data["id"]), remaining_balance=data.get("remainingBalance"))
            if data.get("status") == "REJECTED":
                raise insufficient_balance()
        if response.status_code == 422 and data.get("code") == "INSUFFICIENT_BALANCE":
            raise insufficient_balance()

        log.error(
            "Payments Service returned an unexpected response for order %s: status %s, body %s",
            order_id, response.status_code, body_snippet(response),
        )
        raise payments_unavailable()


class NotificationsClient(_GatewayClient):
    def notify(self, user_id: str, order_id: str, notification_type: str) -> bool:
        """Sends ORDER_PAID or ORDER_READY. Never raises: returns False on failure."""
        try:
            url = f"{self.base_url}/api/v1/notifications"
            body = {"userId": user_id, "orderId": order_id, "type": notification_type}
            response = self._send("POST", url, json=body)
            if response.status_code in (200, 201):
                log.info("Notification %s sent for order %s", notification_type, order_id)
                return True
            if response.status_code == 429:
                cause = f"GATEWAY_RATE_LIMITED: status 429, retryAfter={_retry_after(response)}"
            else:
                cause = f"status {response.status_code}: {body_snippet(response)}"
        except ServiceTokenError as exc:
            cause = f"service token not available: {exc}"
        except httpx.TimeoutException as exc:
            cause = f"timeout after {self.timeout} s: {type(exc).__name__}"
        except httpx.HTTPError as exc:
            cause = f"Notifications Service unreachable: {type(exc).__name__}: {exc}"
        except Exception as exc:  # best effort: nothing may break the order flow
            cause = f"unexpected error: {type(exc).__name__}: {exc}"
        log.warning(
            "Notification %s for order %s could not be sent (%s). The order flow continues.",
            notification_type, order_id, cause,
        )
        return False


def get_menu_client() -> MenuClient:
    return MenuClient(
        settings.menu_service_url, settings.http_timeout_seconds, get_http_client(), get_service_token_provider()
    )


def get_payments_client() -> PaymentsClient:
    return PaymentsClient(
        settings.payments_service_url, settings.http_timeout_seconds, get_http_client(), get_service_token_provider()
    )


def get_notifications_client() -> NotificationsClient:
    return NotificationsClient(
        settings.notifications_service_url,
        settings.notifications_timeout_seconds,
        get_http_client(),
        get_service_token_provider(),
    )
