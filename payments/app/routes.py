"""HTTP endpoints aligned with .docs/openapi.yaml."""
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from fastapi.routing import APIRoute
from sqlalchemy.orm import Session

from app.database import get_session
from app.schemas import CreatePaymentRequest, CreateTopUpRequest, PaymentResponse, WalletResponse
from app.security import CurrentUser, Role, current_user, require_role
from app.service import PaymentService


def _role_guarded_route(*allowed_roles: Role) -> type[APIRoute]:
    """Enforce route role permissions before FastAPI validates path/body parameters."""

    class RoleGuardedRoute(APIRoute):
        def get_route_handler(self):
            original_handler = super().get_route_handler()

            async def handler(request: Request) -> Response:
                user = current_user(request)
                require_role(user, *allowed_roles)
                return await original_handler(request)

            return handler

    return RoleGuardedRoute


def get_service(session: Session = Depends(get_session)) -> PaymentService:
    return PaymentService(session)


payments_create_router = APIRouter(route_class=_role_guarded_route(Role.SERVICE))
payments_get_router = APIRouter(route_class=_role_guarded_route(Role.CUSTOMER, Role.ADMIN))
wallets_me_router = APIRouter(route_class=_role_guarded_route(Role.CUSTOMER))
wallets_topup_router = APIRouter(route_class=_role_guarded_route(Role.ADMIN))


@payments_create_router.post("/payments", status_code=201, response_model=PaymentResponse, tags=["Payments"])
def create_payment(
    body: CreatePaymentRequest,
    response: Response,
    user: CurrentUser = Depends(current_user),
    service: PaymentService = Depends(get_service),
) -> PaymentResponse:
    payment = service.create_payment(body, user)
    response.headers["Location"] = f"/api/v1/payments/{payment.id}"
    return PaymentResponse.from_entity(payment)


@payments_get_router.get("/payments/{paymentId}", response_model=PaymentResponse, tags=["Payments"])
def get_payment(
    paymentId: UUID,
    user: CurrentUser = Depends(current_user),
    service: PaymentService = Depends(get_service),
) -> PaymentResponse:
    return PaymentResponse.from_entity(service.get_payment(str(paymentId), user))


@wallets_me_router.get("/wallets/me", response_model=WalletResponse, tags=["Wallets"])
def get_my_wallet(
    user: CurrentUser = Depends(current_user),
    service: PaymentService = Depends(get_service),
) -> WalletResponse:
    return WalletResponse.from_entity(service.get_my_wallet(user))


@wallets_topup_router.post("/wallets/{userId}/top-ups", status_code=201, response_model=WalletResponse, tags=["Wallets"])
def top_up_wallet(
    userId: UUID,
    body: CreateTopUpRequest,
    user: CurrentUser = Depends(current_user),
    service: PaymentService = Depends(get_service),
) -> WalletResponse:
    return WalletResponse.from_entity(service.top_up_wallet(str(userId), body.amount, user))


router = APIRouter(prefix="/api/v1")
router.include_router(payments_create_router)
router.include_router(payments_get_router)
router.include_router(wallets_me_router)
router.include_router(wallets_topup_router)
