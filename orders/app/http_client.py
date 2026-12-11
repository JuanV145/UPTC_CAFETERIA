"""Application-wide httpx.Client (connection pool), created on first use."""
import threading

import httpx

MAX_LOGGED_BODY = 300

_lock = threading.Lock()
_client: httpx.Client | None = None


def get_http_client() -> httpx.Client:
    global _client
    with _lock:
        if _client is None:
            _client = httpx.Client()
        return _client


def close_http_client() -> None:
    global _client
    with _lock:
        client, _client = _client, None
    if client is not None:
        client.close()


def body_snippet(response: httpx.Response) -> str:
    """Response body for the logs: one line, at most 300 characters."""
    return " ".join(response.text.split())[:MAX_LOGGED_BODY]
