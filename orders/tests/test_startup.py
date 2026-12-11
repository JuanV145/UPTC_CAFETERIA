"""Configuration defaults and startup behaviour."""
import asyncio
import logging
import runpy
from dataclasses import replace
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import http_client, main, service_token
from app.main import app

CONFIG_PATH = Path(__file__).resolve().parent.parent / "app" / "config.py"
VARIABLES = [
    "API_GATEWAY_URL", "MENU_SERVICE_URL", "PAYMENTS_SERVICE_URL", "NOTIFICATIONS_SERVICE_URL", "KEYCLOAK_TOKEN_URL",
    "SERVICE_CLIENT_ID", "SERVICE_CLIENT_SECRET", "GATEWAY_SHARED_SECRET", "HTTP_TIMEOUT_SECONDS",
    "NOTIFICATIONS_TIMEOUT_SECONDS",
]


@pytest.fixture()
def load_settings(monkeypatch):
    def _load(**env):
        for name in VARIABLES:
            monkeypatch.delenv(name, raising=False)
        for name, value in env.items():
            monkeypatch.setenv(name, value)
        return runpy.run_path(str(CONFIG_PATH))["settings"]

    return _load


def test_defaults(load_settings):
    settings = load_settings()
    assert settings.api_gateway_url == "http://localhost:8080"
    assert settings.menu_service_url == settings.payments_service_url == "http://localhost:8080"
    assert settings.notifications_service_url == "http://localhost:8080"
    assert settings.keycloak_token_url == "http://localhost:8180/realms/cafeteria/protocol/openid-connect/token"
    assert settings.service_client_id == "svc-orders"
    assert settings.service_client_secret == settings.gateway_shared_secret == ""
    assert (settings.http_timeout_seconds, settings.notifications_timeout_seconds) == (3, 2)


def test_service_urls_default_to_the_gateway(load_settings):
    settings = load_settings(API_GATEWAY_URL="https://gateway.test/", PAYMENTS_SERVICE_URL="http://payments:8083/")
    assert settings.menu_service_url == settings.notifications_service_url == "https://gateway.test"
    assert settings.payments_service_url == "http://payments:8083"


def test_empty_variables_count_as_undefined(load_settings):
    settings = load_settings(API_GATEWAY_URL="https://gateway.test", MENU_SERVICE_URL="", HTTP_TIMEOUT_SECONDS="")
    assert settings.menu_service_url == "https://gateway.test"
    assert settings.http_timeout_seconds == 3


def test_settings_repr_hides_secrets(load_settings):
    settings = load_settings(SERVICE_CLIENT_SECRET="secret-one", GATEWAY_SHARED_SECRET="secret-two")
    assert "secret-one" not in repr(settings) and "secret-two" not in repr(settings)


def test_startup_log_shows_urls_but_never_secrets(monkeypatch, caplog):
    monkeypatch.setattr(main, "settings", replace(
        main.settings, api_gateway_url="https://gateway.test", service_client_secret="secret-one",
        gateway_shared_secret="secret-two",
    ))
    with caplog.at_level(logging.INFO):
        main.log_configuration()
    assert "https://gateway.test" in caplog.text and "svc-orders" in caplog.text
    assert "secret-one" not in caplog.text and "secret-two" not in caplog.text
    assert not [r for r in caplog.records if r.levelno >= logging.WARNING]


def test_startup_log_warns_about_empty_secrets(monkeypatch, caplog):
    monkeypatch.setattr(main, "settings", replace(main.settings, service_client_secret="", gateway_shared_secret=""))
    main.log_configuration()
    levels = {r.getMessage().split(" ")[0]: r.levelname for r in caplog.records if r.levelno >= logging.WARNING}
    assert levels == {"GATEWAY_SHARED_SECRET": "ERROR", "SERVICE_CLIENT_SECRET": "WARNING"}


def test_process_exits_with_1_when_the_database_never_answers(monkeypatch, caplog):
    attempts = []

    def unreachable():
        attempts.append(1)
        raise ConnectionError("database is down")

    monkeypatch.setattr(main, "init_database", unreachable)
    monkeypatch.setattr(main, "DATABASE_RETRY_SECONDS", 0)

    async def start():
        async with main.lifespan(app):
            pytest.fail("the service must not start without a database")

    with pytest.raises(SystemExit) as stopped:
        asyncio.run(start())
    assert stopped.value.code == 1
    assert len(attempts) == main.DATABASE_ATTEMPTS
    assert [r for r in caplog.records if r.levelname == "CRITICAL"]


def test_shutdown_closes_the_shared_http_client(client):
    with TestClient(app):
        first = http_client.get_http_client()
        provider = service_token.get_service_token_provider()
        assert http_client.get_http_client() is first
        assert service_token.get_service_token_provider() is provider
    assert first.is_closed
    # A later start gets a fresh client instead of the closed one.
    assert not http_client.get_http_client().is_closed
    assert service_token.get_service_token_provider() is not provider
