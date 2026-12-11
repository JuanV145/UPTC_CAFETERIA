"""Shared pytest fixtures: in-memory SQLite database and gateway header helpers."""
import os

os.environ.setdefault("DATABASE_URL", "sqlite+pysqlite:///:memory:")
os.environ.setdefault("GATEWAY_SHARED_SECRET", "test-gateway-secret")

from pathlib import Path  # noqa: E402

import pytest  # noqa: E402
import yaml  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from jsonschema import Draft7Validator  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app import database  # noqa: E402
from app.database import Base  # noqa: E402
from app.main import app  # noqa: E402

GATEWAY_SECRET = os.environ["GATEWAY_SHARED_SECRET"]

ANA_ID = "3fa85f64-5717-4562-b3fc-2c963f66afa6"
BOB_ID = "11111111-2222-4333-8444-555555555555"
CAFETERIA_ID = "22222222-3333-4444-8555-666666666666"
ADMIN_ID = "33333333-4444-4555-8666-777777777777"
SVC_ORDERS_ID = "99999999-aaaa-4bbb-8ccc-dddddddddddd"
ORDER_ID = "b7e1c0a2-1f3d-4c55-9a8e-2f6d7c1a9b10"

ERROR_KEYS = {"timestamp", "status", "error", "code", "message", "path", "correlationId", "details"}

SPEC = yaml.safe_load((Path(__file__).resolve().parent.parent / ".docs" / "openapi.yaml").read_text(encoding="utf-8"))
SCHEMAS = SPEC["components"]["schemas"]


def to_json_schema(node):
    """Convert an OpenAPI 3.0 schema fragment into a JSON Schema Draft-7 structure."""
    if isinstance(node, list):
        return [to_json_schema(item) for item in node]
    if not isinstance(node, dict):
        return node
    if "$ref" in node:
        return to_json_schema(SCHEMAS[node["$ref"].split("/")[-1]])
    out = {k: to_json_schema(v) for k, v in node.items() if k not in {"example", "readOnly", "nullable", "format"}}
    if node.get("nullable"):
        out = {"anyOf": [out, {"type": "null"}]}
    return out


def validate_contract_schema(instance, schema_name: str) -> None:
    """Assert that a response payload conforms to .docs/openapi.yaml."""
    validator = Draft7Validator(to_json_schema(SCHEMAS[schema_name]))
    errors = list(validator.iter_errors(instance))
    assert not errors, [err.message for err in errors]


def gateway_headers(
    user_id: str | None = None,
    role: str | None = None,
    secret: str | None = GATEWAY_SECRET,
    correlation_id: str | None = None,
) -> dict[str, str]:
    """Build gateway headers; pass None to omit any header."""
    raw = {
        "X-Gateway-Secret": secret,
        "X-User-ID": user_id,
        "X-User-Role": role,
        "X-Correlation-ID": correlation_id,
    }
    return {k: v for k, v in raw.items() if v is not None}


ANA_HEADERS = gateway_headers(ANA_ID, "CUSTOMER")
BOB_HEADERS = gateway_headers(BOB_ID, "CUSTOMER")
CAFETERIA_HEADERS = gateway_headers(CAFETERIA_ID, "CAFETERIA")
ADMIN_HEADERS = gateway_headers(ADMIN_ID, "ADMIN")
SERVICE_HEADERS = gateway_headers(SVC_ORDERS_ID, "SERVICE")


def assert_problem_error(response, expected_status: int, expected_code: str) -> dict:
    """Assert common application/problem+json shape, status, code, and correlationId."""
    assert response.status_code == expected_status, response.text
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert set(body) == ERROR_KEYS
    assert body["status"] == expected_status
    assert body["code"] == expected_code
    assert body["correlationId"] == response.headers["X-Correlation-ID"]
    validate_contract_schema(body, "ErrorResponse")
    return body


@pytest.fixture()
def client(monkeypatch):
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    monkeypatch.setattr(database, "engine", engine)
    monkeypatch.setattr(database, "SessionLocal", session_factory)
    Base.metadata.create_all(engine)

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client

    engine.dispose()


@pytest.fixture()
def create_notification(client):
    def _create(
        user_id: str = ANA_ID,
        order_id: str = ORDER_ID,
        notif_type: str = "ORDER_PAID",
        headers: dict[str, str] | None = None,
    ):
        return client.post(
            "/api/v1/notifications",
            json={"userId": user_id, "orderId": order_id, "type": notif_type},
            headers=headers if headers is not None else SERVICE_HEADERS,
        )

    return _create
