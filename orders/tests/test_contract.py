"""Checks that real responses match the schemas of .docs/openapi.yaml."""
from pathlib import Path

import pytest
import yaml
from jsonschema import Draft7Validator

from tests.conftest import ANA, CAFETERIA, SOLD_OUT_ID, gateway_headers

SPEC = yaml.safe_load((Path(__file__).resolve().parent.parent / ".docs" / "openapi.yaml").read_text())
SCHEMAS = SPEC["components"]["schemas"]


def to_json_schema(node):
    """OpenAPI 3.0 -> JSON Schema: resolve $ref, translate nullable, drop OpenAPI-only keys."""
    if isinstance(node, list):
        return [to_json_schema(n) for n in node]
    if not isinstance(node, dict):
        return node
    if "$ref" in node:
        return to_json_schema(SCHEMAS[node["$ref"].split("/")[-1]])
    out = {k: to_json_schema(v) for k, v in node.items() if k not in {"example", "readOnly", "nullable", "format"}}
    if node.get("nullable"):
        out = {"anyOf": [out, {"type": "null"}]}
    return out


def validate(instance, schema_name):
    errors = list(Draft7Validator(to_json_schema(SCHEMAS[schema_name])).iter_errors(instance))
    assert not errors, [e.message for e in errors]


def test_order_responses_match_contract(client, create_order):
    order = create_order().json()
    validate(order, "Order")
    paid = client.post(f"/api/v1/orders/{order['id']}/pay", headers=ANA).json()
    validate(paid, "Order")
    for item in client.get("/api/v1/orders", headers=CAFETERIA).json():
        validate(item, "Order")


def test_health_matches_contract(client):
    validate(client.get("/health").json(), "HealthStatus")


@pytest.mark.parametrize(
    "call",
    [
        lambda c, co: c.get("/api/v1/orders"),
        lambda c, co: co([{"productId": SOLD_OUT_ID, "quantity": 1}]),
        lambda c, co: co([{"productId": "bad", "quantity": 0}]),
    ],
)
def test_error_responses_match_contract(client, create_order, call):
    validate(call(client, create_order).json(), "ErrorResponse")


def test_missing_gateway_secret_matches_contract(client):
    response = client.get("/api/v1/orders", headers=gateway_headers("ana-0001", "CUSTOMER", secret=None))
    assert response.status_code == 401
    validate(response.json(), "ErrorResponse")


def test_every_order_operation_documents_401():
    for path, item in SPEC["paths"].items():
        for method, operation in item.items():
            if path != "/health" and method in {"get", "post", "patch"}:
                assert operation["responses"]["401"] == {"$ref": "#/components/responses/Unauthorized"}


def test_every_status_code_returned_is_documented():
    documented = {
        (path, method): set(op["responses"])
        for path, item in SPEC["paths"].items()
        for method, op in item.items()
        if method in {"get", "post", "patch"}
    }
    assert {"200", "400", "401", "403", "404", "409", "422", "500", "503"} <= documented[("/api/v1/orders/{orderId}/pay", "post")]
    assert {"201", "409", "422", "503"} <= documented[("/api/v1/orders", "post")]
    assert {"409"} <= documented[("/api/v1/orders/{orderId}/status", "patch")]
