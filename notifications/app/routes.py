"""HTTP endpoints for /api/v1/notifications aligned with .docs/openapi.yaml."""
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.database import get_session
from app.errors import ApiError
from app.schemas import CreateNotificationRequest, NotificationResponse
from app.security import CurrentUser, Role, require_roles
from app.service import NotificationService

router = APIRouter(prefix="/api/v1/notifications", tags=["Notifications"])


def get_service(session: Session = Depends(get_session)) -> NotificationService:
    return NotificationService(session)


def parse_is_read(
    isRead: str | None = Query(default=None, description="Return only notifications with this read value."),
) -> bool | None:
    """Strictly parse optional ?isRead=true|false; reject any other value with 400 VALIDATION_ERROR."""
    if isRead is None:
        return None
    normalized = isRead.strip().lower()
    if normalized == "true":
        return True
    if normalized == "false":
        return False
    raise ApiError(
        400,
        "VALIDATION_ERROR",
        "One or more request fields are invalid.",
        [{"field": "isRead", "issue": "isRead must be 'true' or 'false'."}],
    )


@router.post("", status_code=201, response_model=NotificationResponse)
def create_notification(
    body: CreateNotificationRequest,
    response: Response,
    actor: CurrentUser = Depends(require_roles(Role.SERVICE)),
    service: NotificationService = Depends(get_service),
) -> NotificationResponse:
    entity = service.create_notification(body, actor)
    response.headers["Location"] = f"/api/v1/notifications/{entity.id}"
    return NotificationResponse.from_entity(entity)


@router.get("", response_model=list[NotificationResponse])
def list_notifications(
    actor: CurrentUser = Depends(require_roles(Role.CUSTOMER)),
    is_read: bool | None = Depends(parse_is_read),
    service: NotificationService = Depends(get_service),
) -> list[NotificationResponse]:
    return [NotificationResponse.from_entity(item) for item in service.list_notifications(actor, is_read)]


@router.patch("/{notificationId}/read", response_model=NotificationResponse)
def mark_notification_as_read(
    notificationId: UUID,
    actor: CurrentUser = Depends(require_roles(Role.CUSTOMER)),
    service: NotificationService = Depends(get_service),
) -> NotificationResponse:
    entity = service.mark_as_read(str(notificationId), actor)
    return NotificationResponse.from_entity(entity)
