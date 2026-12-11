"""Business rules for notification registration, listing, and read status."""
import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import forbidden, notification_not_found
from app.logging_config import correlation_id_var
from app.models import NotificationEntity, utcnow
from app.schemas import CreateNotificationRequest, NotificationType
from app.security import CurrentUser, Role, require_role

log = logging.getLogger("app.service")


def build_notification_message(notification_type: NotificationType, order_id: str) -> str:
    """Build a human-readable English message including the order identifier."""
    if notification_type == NotificationType.ORDER_PAID:
        return f"Your order {order_id} was paid successfully."
    return f"Your order {order_id} is ready for pickup."


class NotificationService:
    """Domain operations for managing user notifications."""

    def __init__(self, session: Session) -> None:
        self.session = session

    def create_notification(self, payload: CreateNotificationRequest, actor: CurrentUser) -> NotificationEntity:
        """Persist a notification for body.userId (never X-User-ID) and log simulated dispatch."""
        require_role(actor, Role.SERVICE)

        message = build_notification_message(payload.type, payload.orderId)
        entity = NotificationEntity(
            user_id=payload.userId,
            order_id=payload.orderId,
            type=payload.type.value,
            message=message,
            is_read=False,
            read_at=None,
        )
        self.session.add(entity)
        self.session.commit()

        log.info(
            "Notification dispatched (simulated) id=%s type=%s orderId=%s userId=%s",
            entity.id,
            entity.type,
            entity.order_id,
            entity.user_id,
            extra={
                "event": "NOTIFICATION_DISPATCHED",
                "correlationId": correlation_id_var.get(),
                "notificationId": entity.id,
                "userId": entity.user_id,
                "orderId": entity.order_id,
                "type": entity.type,
            },
        )
        return entity

    def list_notifications(self, actor: CurrentUser, is_read: bool | None = None) -> list[NotificationEntity]:
        """Return notifications owned by the authenticated customer, newest first."""
        require_role(actor, Role.CUSTOMER)

        stmt = (
            select(NotificationEntity)
            .where(NotificationEntity.user_id == actor.user_id)
            .order_by(NotificationEntity.created_at.desc(), NotificationEntity.created_seq.desc())
        )
        if is_read is not None:
            stmt = stmt.where(NotificationEntity.is_read == is_read)
        return list(self.session.scalars(stmt).all())

    def mark_as_read(self, notification_id: str, actor: CurrentUser) -> NotificationEntity:
        """Idempotently mark a notification as read if owned by the authenticated customer."""
        require_role(actor, Role.CUSTOMER)

        stmt = select(NotificationEntity).where(NotificationEntity.id == notification_id).with_for_update()
        entity = self.session.scalars(stmt).first()
        if entity is None:
            self.session.rollback()
            raise notification_not_found()
        if entity.user_id != actor.user_id:
            self.session.rollback()
            raise forbidden()

        if not entity.is_read:
            entity.is_read = True
            entity.read_at = utcnow()
            self.session.commit()
        else:
            self.session.rollback()
        return entity
