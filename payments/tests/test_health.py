"""Healthcheck, startup exponential backoff, correlation ID, JSON logging, and OpenAPI tests."""
import json
import uuid
from dataclasses import replace

import pytest
import yaml

from app import database, main
from tests.conftest import (
    ANA_HEADERS,
    GATEWAY_SECRET,
    OPENAPI_SPEC,
    assert_problem_error,
    gateway_headers,
    validate_contract_schema,
)


def test_health_up_matches_contract(client):
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "UP"
    assert body["service"] == "payments-service"
    validate_contract_schema(body, "HealthStatus")
    uuid.UUID(res.headers["X-Correlation-ID"])


def test_health_returns_503_when_db_fails(client, monkeypatch):
    class BrokenEngine:
        def connect(self):
            raise RuntimeError("database connection refused")

    monkeypatch.setattr(database, "engine", BrokenEngine())
    cid = "8af32b6c-760f-42d3-a120-9c386683ca2e"
    res = client.get("/health", headers={"X-Correlation-ID": cid})
    body = assert_problem_error(res, 503, "SERVICE_NOT_READY")
    assert body["correlationId"] == cid


def test_correlation_id_preserved_and_generated_on_success_and_errors(client):
    valid_cid = "8af32b6c-760f-42d3-a120-9c386683ca2e"

    # Preserved on success
    ok_res = client.get("/api/v1/wallets/me", headers={**ANA_HEADERS, "X-Correlation-ID": valid_cid})
    assert ok_res.status_code == 200
    assert ok_res.headers["X-Correlation-ID"] == valid_cid

    # Preserved on 401 error
    err_res = client.get(
        "/api/v1/wallets/me",
        headers=gateway_headers("x", "CUSTOMER", secret="wrong", correlation_id=valid_cid),
    )
    assert_problem_error(err_res, 401, "UNAUTHORIZED")
    assert err_res.headers["X-Correlation-ID"] == valid_cid

    # Generated UUID v4 when missing or invalid
    for bad_cid in (None, "not-a-uuid", "12345"):
        headers = {**ANA_HEADERS}
        if bad_cid is not None:
            headers["X-Correlation-ID"] = bad_cid
        res = client.get("/api/v1/wallets/me", headers=headers)
        assert res.status_code == 200
        generated = res.headers["X-Correlation-ID"]
        assert generated != bad_cid
        assert uuid.UUID(generated).version == 4


def test_structured_json_logs_emitted_to_stdout(client, capsys):
    cid = "11111111-2222-4333-8444-555555555555"
    res = client.get("/api/v1/wallets/me", headers={**ANA_HEADERS, "X-Correlation-ID": cid})
    assert res.status_code == 200

    captured = capsys.readouterr().out.strip().splitlines()
    parsed = [json.loads(line) for line in captured if line.strip()]
    req_logs = [entry for entry in parsed if entry.get("path") == "/api/v1/wallets/me" and entry.get("status") == 200]
    assert req_logs, f"Expected JSON request log in stdout, got: {parsed}"

    entry = req_logs[-1]
    assert set(entry.keys()) >= {
        "timestamp",
        "level",
        "service",
        "correlationId",
        "method",
        "path",
        "status",
        "latencyMs",
        "message",
    }
    assert entry["service"] == "payments-service"
    assert entry["correlationId"] == cid
    assert entry["method"] == "GET"
    assert entry["status"] == 200
    assert isinstance(entry["latencyMs"], (int, float))
    assert GATEWAY_SECRET not in json.dumps(parsed)


def test_startup_wait_for_database_uses_exponential_backoff(monkeypatch):
    sleeps: list[float] = []
    attempts = {"count": 0}

    def flaky_init():
        attempts["count"] += 1
        if attempts["count"] < 4:
            raise ConnectionError("db starting")

    monkeypatch.setattr(main, "init_database", flaky_init)
    monkeypatch.setattr(main.time, "sleep", lambda sec: sleeps.append(sec))
    monkeypatch.setattr(
        main,
        "settings",
        replace(main.settings, db_connect_attempts=5, db_retry_initial_seconds=0.5, db_retry_max_seconds=1.5),
    )

    main.wait_for_database()
    assert attempts["count"] == 4
    assert sleeps == [0.5, 1.0, 1.5]


def test_startup_exits_with_1_when_database_remains_unavailable(monkeypatch):
    sleeps: list[float] = []

    def always_down():
        raise ConnectionError("db unreachable")

    monkeypatch.setattr(main, "init_database", always_down)
    monkeypatch.setattr(main.time, "sleep", lambda sec: sleeps.append(sec))
    monkeypatch.setattr(
        main,
        "settings",
        replace(main.settings, db_connect_attempts=3, db_retry_initial_seconds=0.25, db_retry_max_seconds=2.0),
    )

    with pytest.raises(SystemExit) as exc:
        main.wait_for_database()
    assert exc.value.code == 1
    assert sleeps == [0.25, 0.5]


def test_openapi_yaml_endpoint_and_contract_responses(client):
    res = client.get("/openapi.yaml")
    assert res.status_code == 200
    served = yaml.safe_load(res.text)
    assert served == OPENAPI_SPEC
    assert client.get("/openapi.json").json() == OPENAPI_SPEC

    post_pay_responses = set(OPENAPI_SPEC["paths"]["/api/v1/payments"]["post"]["responses"].keys())
    assert {"201", "400", "401", "403", "422", "500"} <= post_pay_responses


def test_config_defaults_and_startup_log_safety(monkeypatch, capsys):
    import runpy
    from pathlib import Path

    config_path = Path(__file__).resolve().parent.parent / "app" / "config.py"
    for var in ("PORT", "DATABASE_URL", "GATEWAY_SHARED_SECRET", "INITIAL_WALLET_BALANCE", "LOG_LEVEL"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("GATEWAY_SHARED_SECRET", "")
    loaded = runpy.run_path(str(config_path))["settings"]
    assert loaded.port == 8083
    assert loaded.initial_wallet_balance == 50000
    assert loaded.gateway_shared_secret == ""

    # Empty secret logs ERROR without leaking any secret value
    from app import security

    monkeypatch.setattr(security, "settings", replace(security.settings, gateway_shared_secret=""))
    main.log_configuration()
    out = capsys.readouterr().out
    assert "GATEWAY_SHARED_SECRET is empty" in out
    assert GATEWAY_SECRET not in out

