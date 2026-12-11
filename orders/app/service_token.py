"""Service token (OAuth2 client_credentials) used to call other services.

The gateway only accepts POST /payments and POST /notifications with a token of
role SERVICE. Orders gets it from Keycloak with the svc-orders client and caches
it until shortly before it expires (ADR003).
"""
import logging
import threading
import time
from collections.abc import Callable

import httpx

from app.config import settings
from app.http_client import body_snippet, get_http_client

log = logging.getLogger("app.service_token")

RENEWAL_MARGIN_SECONDS = 30


class ServiceTokenError(Exception):
    """The service token could not be obtained from Keycloak."""


class ServiceTokenProvider:
    """Thread-safe token cache: FastAPI runs the sync endpoints in a thread pool."""

    def __init__(
        self,
        token_url: str,
        client_id: str,
        client_secret: str,
        http: httpx.Client,
        timeout: float,
        clock: Callable[[], float] = time.monotonic,
    ):
        self._token_url = token_url
        self._client_id = client_id
        self._client_secret = client_secret
        self._http = http
        self._timeout = timeout
        self._clock = clock
        self._lock = threading.Lock()
        self._cached: tuple[str, float] | None = None  # (token, expiration)
        self._failures = 0

    def get(self) -> str:
        token = self._valid_token()
        if token is not None:
            return token
        failures = self._failures
        with self._lock:
            token = self._valid_token()
            if token is not None:
                return token
            if self._failures != failures:
                # Another thread failed while this one waited. Share its result: if
                # every waiter retried in turn, the timeouts would add up.
                raise ServiceTokenError("The token request of another thread failed.")
            try:
                self._cached = self._request()
            except ServiceTokenError:
                self._failures += 1
                raise
            return self._cached[0]

    def invalidate(self, token: str | None = None) -> None:
        """Drops the cached token; with `token`, only if it is still the cached one."""
        with self._lock:
            if token is None or (self._cached is not None and self._cached[0] == token):
                self._cached = None

    def _valid_token(self) -> str | None:
        cached = self._cached
        if cached is not None and cached[1] - self._clock() > RENEWAL_MARGIN_SECONDS:
            return cached[0]
        return None

    def _request(self) -> tuple[str, float]:
        try:
            response = self._http.post(
                self._token_url,
                data={
                    "grant_type": "client_credentials",
                    "client_id": self._client_id,
                    "client_secret": self._client_secret,
                },
                headers={"Accept": "application/json"},
                timeout=self._timeout,
            )
        except (httpx.HTTPError, httpx.InvalidURL) as exc:
            log.error("Service token request failed: POST %s -> %s: %s", self._token_url, type(exc).__name__, exc)
            raise ServiceTokenError(f"Keycloak is unreachable ({type(exc).__name__}).") from exc

        if response.status_code != 200:
            log.error("Keycloak returned %s for the service token: %s", response.status_code, self._safe_body(response))
            raise ServiceTokenError(f"Keycloak returned status {response.status_code}.")
        try:
            data = response.json()
            token, expires_in = data["access_token"], float(data["expires_in"])
            if not isinstance(token, str) or not token:
                raise ValueError("access_token is empty")
        except (ValueError, KeyError, TypeError):
            log.error(
                "Keycloak returned %s with an unexpected token body: %s",
                response.status_code, self._safe_body(response),
            )
            # "from None": the original error could quote the body, which may hold a token.
            raise ServiceTokenError("Keycloak returned an unexpected token body.") from None
        return token, self._clock() + expires_in

    def _safe_body(self, response: httpx.Response) -> str:
        text = response.text
        if "access_token" in text or (self._client_secret and self._client_secret in text):
            return "<redacted: contains a credential>"
        return body_snippet(response)


_provider_lock = threading.Lock()
_provider: ServiceTokenProvider | None = None


def get_service_token_provider() -> ServiceTokenProvider:
    global _provider
    with _provider_lock:
        if _provider is None:
            _provider = ServiceTokenProvider(
                token_url=settings.keycloak_token_url,
                client_id=settings.service_client_id,
                client_secret=settings.service_client_secret,
                http=get_http_client(),
                timeout=settings.http_timeout_seconds,
            )
        return _provider


def reset_service_token_provider() -> None:
    """Called on shutdown, together with the HTTP client the provider uses."""
    global _provider
    with _provider_lock:
        _provider = None
