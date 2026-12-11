"""Simulations (mocks) of Menu, Payments, Notifications and the Keycloak token endpoint.

Rule 3 of the project: while the other teams finish, Orders works against
mocks generated from the approved contracts. The same app is started four times
in docker-compose (menu-mock, payments-mock, notifications-mock, keycloak-mock)
so each one can be stopped on its own, e.g. `docker compose stop notifications-mock`
for the resilience test.

State lives in memory and resets when the container restarts.
"""
import logging
import os
import uuid
from datetime import datetime, timezone

from fastapi import FastAPI, Header, Request
from fastapi.responses import JSONResponse

logging.basicConfig(level="INFO", format="%(asctime)s %(levelname)s [mock] %(message)s")
log = logging.getLogger("mock")

MOCK_NAME = os.getenv("MOCK_NAME", "mock-services")
INITIAL_BALANCE = 50000

app = FastAPI(title=f"Mock {MOCK_NAME}")


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def problem(status: int, error: str, code: str, message: str, path: str, cid: str | None) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        media_type="application/problem+json",
        content={
            "timestamp": now(), "status": status, "error": error, "code": code, "message": message,
            "path": path, "correlationId": cid or str(uuid.uuid4()), "details": [],
        },
    )


@app.middleware("http")
async def require_bearer_token(request: Request, call_next):
    """Like the gateway: every /api/v1 call needs a bearer token (any value is accepted)."""
    if request.url.path.startswith("/api/v1/"):
        scheme, _, token = request.headers.get("Authorization", "").partition(" ")
        if scheme.lower() != "bearer" or not token.strip():
            return problem(401, "Unauthorized", "UNAUTHORIZED", "A valid bearer token is required.",
                           request.url.path, request.headers.get("X-Correlation-ID"))
    return await call_next(request)


# ----------------------------------------------------------------- Keycloak (Team D)
@app.post("/realms/cafeteria/protocol/openid-connect/token")
def service_token():
    return {"access_token": "mock-service-token", "token_type": "Bearer", "expires_in": 300}


@app.get("/health")
def health():
    return {"status": "UP", "service": MOCK_NAME, "timestamp": now()}


# ------------------------------------------------------------------ Menu (Team A)
def _product(pid: str, name: str, description: str, category: str, price: int, available: bool) -> dict:
    return {
        "id": pid, "name": name, "description": description, "category": category, "price": price,
        "isAvailable": available, "isRetired": False,
        "createdAt": "2026-11-18T14:00:00Z", "updatedAt": "2026-11-18T14:00:00Z", "retiredAt": None,
    }


PRODUCTS: dict[str, dict] = {
    p["id"]: p
    for p in [
        _product("94e4c10e-1332-48f9-b50f-d8eeae97d2e0", "Executive lunch",
                 "Main course served with soup, rice, salad, and a drink.", "LUNCH", 12000, True),
        _product("54363db5-b4cc-4191-b85f-08ed768d5a2b", "Natural juice",
                 "Fresh seasonal fruit juice.", "DRINK", 4000, True),
        _product("a1b2c3d4-0000-4000-8000-0000000000ff", "Fruit salad",
                 "Seasonal fruit with yogurt (sold out in the mock).", "SNACK", 6000, False),
        _product("a1b2c3d4-0000-4000-8000-00000000beef", "Family lunch",
                 "Lunch for a group (used to test insufficient balance).", "LUNCH", 60000, True),
    ]
}


@app.get("/api/v1/products")
def list_products(category: str | None = None, isAvailable: bool | None = None):
    items = list(PRODUCTS.values())
    if category:
        items = [p for p in items if p["category"] == category]
    if isAvailable is not None:
        items = [p for p in items if p["isAvailable"] == isAvailable]
    return items


@app.get("/api/v1/products/{product_id}")
def get_product(product_id: str, request: Request, x_correlation_id: str | None = Header(default=None)):
    log.info("Menu GET product %s (correlationId=%s)", product_id, x_correlation_id)
    product = PRODUCTS.get(product_id)
    if product is None or product["isRetired"]:
        return problem(404, "Not Found", "PRODUCT_NOT_FOUND", "The requested product does not exist.",
                       request.url.path, x_correlation_id)
    return product


@app.patch("/api/v1/products/{product_id}/availability")
async def set_availability(product_id: str, request: Request, x_correlation_id: str | None = Header(default=None)):
    product = PRODUCTS.get(product_id)
    if product is None:
        return problem(404, "Not Found", "PRODUCT_NOT_FOUND", "The requested product does not exist.",
                       request.url.path, x_correlation_id)
    body = await request.json()
    product["isAvailable"] = bool(body.get("isAvailable"))
    product["updatedAt"] = now()
    return product


# -------------------------------------------------------------- Payments (Team C)
WALLETS: dict[str, int] = {}
PAYMENTS_BY_ORDER: dict[str, dict] = {}


@app.post("/api/v1/payments")
async def create_payment(request: Request, x_correlation_id: str | None = Header(default=None)):
    body = await request.json()
    order_id, user_id, amount = body["orderId"], body["userId"], int(body["amount"])
    log.info("Payments POST order=%s user=%s amount=%s (correlationId=%s)", order_id, user_id, amount, x_correlation_id)

    if order_id in PAYMENTS_BY_ORDER:  # idempotent by orderId
        return JSONResponse(status_code=201, content=PAYMENTS_BY_ORDER[order_id])

    balance = WALLETS.setdefault(user_id, INITIAL_BALANCE)
    if balance < amount:
        return problem(422, "Unprocessable Entity", "INSUFFICIENT_BALANCE",
                       "The wallet balance is not enough to pay the order.", request.url.path, x_correlation_id)
    WALLETS[user_id] = balance - amount
    payment = {
        "id": str(uuid.uuid4()), "orderId": order_id, "userId": user_id, "amount": amount,
        "status": "APPROVED", "remainingBalance": WALLETS[user_id], "createdAt": now(),
    }
    PAYMENTS_BY_ORDER[order_id] = payment
    return JSONResponse(status_code=201, content=payment, headers={"Location": f"/api/v1/payments/{payment['id']}"})


@app.get("/api/v1/wallets/me")
def my_wallet(x_user_id: str = Header(alias="X-User-ID")):
    balance = WALLETS.setdefault(x_user_id, INITIAL_BALANCE)
    return {"userId": x_user_id, "balance": balance, "updatedAt": now()}


# --------------------------------------------------------- Notifications (Team C)
NOTIFICATIONS: list[dict] = []
MESSAGES = {"ORDER_PAID": "Your order was paid successfully.", "ORDER_READY": "Your order is ready for pickup."}


@app.post("/api/v1/notifications")
async def create_notification(request: Request, x_correlation_id: str | None = Header(default=None)):
    body = await request.json()
    notification = {
        "id": str(uuid.uuid4()), "userId": body["userId"], "orderId": body["orderId"], "type": body["type"],
        "message": MESSAGES.get(body["type"], body["type"]), "isRead": False, "createdAt": now(), "readAt": None,
    }
    NOTIFICATIONS.append(notification)
    log.info("Notification %s for user %s order %s (correlationId=%s)",
             body["type"], body["userId"], body["orderId"], x_correlation_id)
    return JSONResponse(status_code=201, content=notification)


@app.get("/api/v1/notifications")
def list_notifications(x_user_id: str = Header(alias="X-User-ID")):
    return [n for n in reversed(NOTIFICATIONS) if n["userId"] == x_user_id]
