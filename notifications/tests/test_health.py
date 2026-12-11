"""Health check, startup exponential backoff, OpenAPI contract, and JSON traceability tests."""
import asyncio
import json
import logging
import time
import uuid

import pytest
import yaml

from app import database, main
from app.main import app
from tests.conftest import (
    ANA_HEADERS,
    ANA_ID,
    ORDER_ID,
    SERVICE_HEADERS,
    SPEC,
    assert_problem_error,
    validate_contract_schema,
)


def test_health_returns_200_and_matches_contract(client):
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "UP"
    assert body["service"] == "notifications-service"
    assert "timestamp" in body
    assert "X-Correlation-ID" in resp.headers
    uuid.UUID(resp.headers["X-Correlation-ID"])
    validate_contract_schema(body, "HealthStatus")


def test_health_returns_503_when_database_fails(client, monkeypatch):
    def broken_connect():
        raise RuntimeError("PostgreSQL connection refused")

    monkeypatch.setattr(database.engine, "connect", broken_connect)
    cid = "8af32b6c-760f-42d3-a120-9c386683ca2e"
    resp = client.get("/health", headers={"X-Correlation-ID": cid})
    body = assert_problem_error(resp, 503, "SERVICE_NOT_READY")
    assert body["path"] == "/health"
    assert body["correlationId"] == cid


def test_correlation_id_propagation_and_invalid_replacement(client):
    cid = "8af32b6c-760f-42d3-a120-9c386683ca2e"
    ok_resp = client.get("/api/v1/notifications", headers={**ANA_HEADERS, "X-Correlation-ID": cid})
    assert ok_resp.status_code == 200
    assert ok_resp.headers["X-Correlation-ID"] == cid

    bad_resp = client.get("/api/v1/notifications", headers={**ANA_HEADERS, "X-Correlation-ID": "invalid-cid"})
    assert bad_resp.status_code == 200
    generated = bad_resp.headers["X-Correlation-ID"]
    assert generated != "invalid-cid"
    uuid.UUID(generated)


def test_structured_json_logs_on_stdout_for_request_and_notification_dispatch(client, capsys):
    cid = str(uuid.uuid4())
    capsys.readouterr()  # clear buffer

    resp = client.post(
        "/api/v1/notifications",
        json={"userId": ANA_ID, "orderId": ORDER_ID, "type": "ORDER_PAID"},
        headers={**SERVICE_HEADERS, "X-Correlation-ID": cid},
    )
    assert resp.status_code == 201
    created = resp.json()

    out = capsys.readouterr().out
    records = [json.loads(line) for line in out.strip().splitlines() if line.strip()]
    assert len(records) >= 2

    dispatch_logs = [r for r in records if r.get("event") == "NOTIFICATION_DISPATCHED"]
    assert len(dispatch_logs) == 1
    dispatch = dispatch_logs[0]
    assert dispatch["correlationId"] == cid
    assert dispatch["notificationId"] == created["id"]
    assert dispatch["userId"] == ANA_ID
    assert dispatch["orderId"] == ORDER_ID
    assert dispatch["type"] == "ORDER_PAID"
    assert dispatch["service"] == "notifications-service"

    http_logs = [r for r in records if r.get("path") == "/api/v1/notifications" and r.get("method") == "POST"]
    assert len(http_logs) == 1
    http_log = http_logs[0]
    for required_key in ("timestamp", "level", "service", "correlationId", "method", "path", "status", "latencyMs", "message"):
        assert required_key in http_log
    assert http_log["service"] == "notifications-service"
    assert http_log["correlationId"] == cid
    assert http_log["status"] == 201
    assert isinstance(http_log["latencyMs"], (int, float))


def test_startup_exponential_backoff_recovers_when_db_comes_up(monkeypatch):
    attempts = []
    delays = []

    def flaky_init():
        attempts.append(1)
        if len(attempts) < 3:
            raise ConnectionError("db starting")

    monkeypatch.setattr(main, "init_database", flaky_init)
    monkeypatch.setattr(main, "DATABASE_ATTEMPTS", 5)
    monkeypatch.setattr(main, "DATABASE_BASE_DELAY_SECONDS", 0.5)
    monkeypatch.setattr(main, "DATABASE_MAX_DELAY_SECONDS", 4.0)
    monkeypatch.setattr(time, "sleep", lambda d: delays.append(d))

    async def start():
        async with main.lifespan(app):
            pass

    asyncio.run(start())
    assert len(attempts) == 3
    assert delays == [0.5, 1.0]


def test_startup_exits_with_1_when_db_never_recovers(monkeypatch, caplog):
    attempts = []
    delays = []

    def dead_db():
        attempts.append(1)
        raise ConnectionError("db down")

    monkeypatch.setattr(main, "init_database", dead_db)
    monkeypatch.setattr(main, "DATABASE_ATTEMPTS", 4)
    monkeypatch.setattr(main, "DATABASE_BASE_DELAY_SECONDS", 0.5)
    monkeypatch.setattr(main, "DATABASE_MAX_DELAY_SECONDS", 1.5)
    monkeypatch.setattr(time, "sleep", lambda d: delays.append(d))

    async def start():
        async with main.lifespan(app):
            pytest.fail("service must not start when database is unreachable")

    with caplog.at_level(logging.CRITICAL):
        with pytest.raises(SystemExit) as exc:
            asyncio.run(start())

    assert exc.value.code == 1
    assert len(attempts) == 4
    assert delays == [0.5, 1.0, 1.5]
    assert any(r.levelname == "CRITICAL" for r in caplog.records)


def test_unhandled_exception_returns_500_problem_json_with_correlation_id(client, monkeypatch):
    def explode(*_args, **_kwargs):
        raise RuntimeError("unexpected failure")

    monkeypatch.setattr("app.service.NotificationService.list_notifications", explode)
    cid = str(uuid.uuid4())
    resp = client.get("/api/v1/notifications", headers={**ANA_HEADERS, "X-Correlation-ID": cid})
    body = assert_problem_error(resp, 500, "INTERNAL_ERROR")
    assert body["correlationId"] == cid


def test_config_defaults_and_secret_hiding(monkeypatch):
    import runpy
    from pathlib import Path

    config_path = Path(__file__).resolve().parent.parent / "app" / "config.py"
    for var in ("PORT", "DATABASE_URL", "GATEWAY_SHARED_SECRET", "LOG_LEVEL", "DB_INIT_MAX_ATTEMPTS"):
        monkeypatch.delenv(var, raising=False)

    loaded = runpy.run_path(str(config_path))["settings"]
    assert loaded.service_name == "notifications-service"
    assert loaded.port == 8084
    assert loaded.gateway_shared_secret == ""

    monkeypatch.setenv("GATEWAY_SHARED_SECRET", "top-secret-value")
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://u:dbpass@db:5432/notifications")
    monkeypatch.setenv("PORT", "")
    loaded_with_secrets = runpy.run_path(str(config_path))["settings"]
    assert loaded_with_secrets.port == 8084
    assert "top-secret-value" not in repr(loaded_with_secrets)
    assert "dbpass" not in repr(loaded_with_secrets)


def test_openapi_yaml_and_json_served_and_document_gateway_and_errors(client):
    yaml_resp = client.get("/openapi.yaml")
    assert yaml_resp.status_code == 200
    parsed_yaml = yaml.safe_load(yaml_resp.text)
    assert parsed_yaml == SPEC

    json_resp = client.get("/openapi.json")
    assert json_resp.status_code == 200
    assert json_resp.json() == SPEC

    for path, item in SPEC["paths"].items():
        if not path.startswith("/api/v1/"):
            continue
        for method, operation in item.items():
            if method in {"get", "post", "patch"}:
                assert "400" in operation["responses"]
                assert "401" in operation["responses"]
                assert "403" in operation["responses"]
                param_refs = [p.get("$ref") for p in operation.get("parameters", []) if "$ref" in p]
                assert "#/components/parameters/GatewaySecret" in param_refs
                assert "#/components/parameters/UserIdHeader" in param_refs
                assert "#/components/parameters/UserRoleHeader" in param_refs
