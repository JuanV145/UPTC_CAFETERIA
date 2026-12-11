"""Pytest fixtures and contract helpers for the Payments Service."""
import os
from pathlib import Path

os.environ.setdefault("DATABASE_URL", "sqlite+pysqlite:///:memory:")
os.environ.setdefault("GATEWAY_SHARED_SECRET", "test-gateway-secret")
os.environ.setdefault("DB_CONNECT_ATTEMPTS", "2")
os.environ.setdefault("DB_RETRY_INITIAL_SECONDS", "0")
os.environ.setdefault("DB_RETRY_MAX_SECONDS", "0")

import pytest  # noqa: E402
import yaml  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from jsonschema import Draft7Validator  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

from app import database  # noqa: E402
from app.database import Base, create_db_engine  # noqa: E402
from app.main import app  # noqa: E402

GATEWAY_SECRET = os.environ["GATEWAY_SHARED_SECRET"]

ANA_ID = "3fa85f64-5717-4562-b3fc-2c963f66afa6"
BOB_ID = "7b8c9d0e-1111-4222-8333-444455556666"
ADMIN_ID = "00000000-0000-4000-8000-000000000001"
CAFETERIA_ID = "00000000-0000-4000-8000-000000000002"
SVC_ORDERS_ID = "00000000-0000-4000-8000-000000000003"

ERROR_KEYS = {"timestamp", "status", "error", "code", "message", "path", "correlationId", "details"}
SPEC_PATH = Path(__file__).resolve().parent.parent / ".docs" / "openapi.yaml"
OPENAPI_SPEC = yaml.safe_load(SPEC_PATH.read_text(encoding="utf-8"))
OPENAPI_SCHEMAS = OPENAPI_SPEC["components"]["schemas"]


def gateway_headers(
    user_id: str | None = None,
    role: str | None = None,
    secret: str | None = GATEWAY_SECRET,
    correlation_id: str | None = None,
) -> dict[str, str]:
    raw = {
        "X-Gateway-Secret": secret,
        "X-User-ID": user_id,
        "X-User-Role": role,
        "X-Correlation-ID": correlation_id,
    }
    return {k: v for k, v in raw.items() if v is not None}


ANA_HEADERS = gateway_headers(ANA_ID, "CUSTOMER")
BOB_HEADERS = gateway_headers(BOB_ID, "CUSTOMER")
ADMIN_HEADERS = gateway_headers(ADMIN_ID, "ADMIN")
CAFETERIA_HEADERS = gateway_headers(CAFETERIA_ID, "CAFETERIA")
SERVICE_HEADERS = gateway_headers(SVC_ORDERS_ID, "SERVICE")


def _to_json_schema(node):
    if isinstance(node, list):
        return [_to_json_schema(item) for item in node]
    if not isinstance(node, dict):
        return node
    if "$ref" in node:
        ref_name = node["$ref"].split("/")[-1]
        return _to_json_schema(OPENAPI_SCHEMAS[ref_name])
    out = {k: _to_json_schema(v) for k, v in node.items() if k not in {"example", "readOnly", "nullable", "format"}}
    if node.get("nullable"):
        out = {"anyOf": [out, {"type": "null"}]}
    return out


def validate_contract_schema(instance: dict, schema_name: str) -> None:
    schema = _to_json_schema(OPENAPI_SCHEMAS[schema_name])
    errors = list(Draft7Validator(schema).iter_errors(instance))
    assert not errors, [e.message for e in errors]


def assert_problem_error(response, status: int, code: str) -> dict:
    assert response.status_code == status, response.text
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert set(body) == ERROR_KEYS
    assert body["status"] == status
    assert body["code"] == code
    assert body["correlationId"] == response.headers["X-Correlation-ID"]
    validate_contract_schema(body, "ErrorResponse")
    return body


@pytest.fixture()
def client(monkeypatch):
    test_engine = create_db_engine("sqlite+pysqlite:///:memory:")
    test_session_local = sessionmaker(bind=test_engine, autoflush=False, expire_on_commit=False)
    monkeypatch.setattr(database, "engine", test_engine)
    monkeypatch.setattr(database, "SessionLocal", test_session_local)
    Base.metadata.create_all(bind=test_engine)

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client

    test_engine.dispose()
