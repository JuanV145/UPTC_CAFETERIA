"""Business rules and atomic transactional operations for wallets and payments."""
import logging

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import settings
from app.errors import forbidden, insufficient_balance, payment_not_found, validation_error
from app.models import PaymentEntity, WalletEntity, utcnow
from app.schemas import MAX_COP_INT64, CreatePaymentRequest
from app.security import CurrentUser, Role, require_role

log = logging.getLogger("app.service")


class PaymentService:
    def __init__(self, session: Session):
        self.session = session

    def _insert_wallet_if_absent(self, user_id: str) -> None:
        now = utcnow()
        dialect = self.session.get_bind().dialect.name
        if dialect == "postgresql":
            stmt = (
                pg_insert(WalletEntity)
                .values(
                    user_id=user_id,
                    balance=settings.initial_wallet_balance,
                    created_at=now,
                    updated_at=now,
                )
                .on_conflict_do_nothing(index_elements=[WalletEntity.user_id])
            )
            self.session.execute(stmt)
            return

        if dialect == "sqlite":
            stmt = (
                sqlite_insert(WalletEntity)
                .values(
                    user_id=user_id,
                    balance=settings.initial_wallet_balance,
                    created_at=now,
                    updated_at=now,
                )
                .on_conflict_do_nothing(index_elements=[WalletEntity.user_id])
            )
            self.session.execute(stmt)
            return

        existing = self.session.scalars(
            select(WalletEntity).where(WalletEntity.user_id == user_id)
        ).first()
        if existing is None:
            try:
                with self.session.begin_nested():
                    self.session.add(
                        WalletEntity(
                            user_id=user_id,
                            balance=settings.initial_wallet_balance,
                            created_at=now,
                            updated_at=now,
                        )
                    )
            except IntegrityError:
                pass

    def _ensure_wallet_for_update(self, user_id: str) -> WalletEntity:
        self._insert_wallet_if_absent(user_id)
        stmt = select(WalletEntity).where(WalletEntity.user_id == user_id).with_for_update()
        return self.session.scalars(stmt).one()

    def _find_payment_by_order(self, order_id: str) -> PaymentEntity | None:
        stmt = select(PaymentEntity).where(PaymentEntity.order_id == order_id)
        return self.session.scalars(stmt).first()

    # ---------------------------------------------------------------- queries

    def get_my_wallet(self, user: CurrentUser) -> WalletEntity:
        require_role(user, Role.CUSTOMER)
        self._insert_wallet_if_absent(user.user_id)
        self.session.commit()
        wallet = self.session.scalars(
            select(WalletEntity).where(WalletEntity.user_id == user.user_id)
        ).one()
        return wallet

    def get_payment(self, payment_id: str, user: CurrentUser) -> PaymentEntity:
        require_role(user, Role.CUSTOMER, Role.ADMIN)
        payment = self.session.scalars(
            select(PaymentEntity).where(PaymentEntity.id == payment_id)
        ).first()
        if payment is None:
            raise payment_not_found()
        if user.role == Role.CUSTOMER and payment.user_id != user.user_id:
            raise forbidden()
        return payment

    # -------------------------------------------------------------- commands

    def top_up_wallet(self, target_user_id: str, amount: int, user: CurrentUser) -> WalletEntity:
        require_role(user, Role.ADMIN)
        wallet = self._ensure_wallet_for_update(target_user_id)
        if wallet.balance + amount > MAX_COP_INT64:
            self.session.rollback()
            raise validation_error(
                "One or more request fields are invalid.",
                [{"field": "amount", "issue": "Resulting wallet balance exceeds maximum allowed COP amount."}],
            )
        wallet.balance += amount
        wallet.updated_at = utcnow()
        self.session.commit()
        log.info("Top-up applied to wallet user=%s amount=%s newBalance=%s", target_user_id, amount, wallet.balance)
        return wallet

    def create_payment(self, request: CreatePaymentRequest, user: CurrentUser) -> PaymentEntity:
        require_role(user, Role.SERVICE)
        order_id = request.orderId
        # Critical: always debit body.userId (the customer), never X-User-ID (svc-orders).
        customer_user_id = str(request.userId)
        amount = request.amount

        existing = self._find_payment_by_order(order_id)
        if existing is not None:
            self.session.expunge(existing)
            self.session.rollback()
            log.info("Idempotent payment replay for order=%s payment=%s", order_id, existing.id)
            return existing

        wallet = self._ensure_wallet_for_update(customer_user_id)

        # Re-check under the row lock in case a concurrent request committed while we waited.
        existing = self._find_payment_by_order(order_id)
        if existing is not None:
            self.session.expunge(existing)
            self.session.rollback()
            log.info("Idempotent payment replay under lock for order=%s payment=%s", order_id, existing.id)
            return existing

        if wallet.balance < amount:
            current_balance = wallet.balance
            # Roll back cleanly without persisting any blocking record for orderId.
            self.session.rollback()
            log.warning(
                "Payment rejected due to insufficient balance order=%s user=%s balance=%s amount=%s",
                order_id,
                customer_user_id,
                current_balance,
                amount,
            )
            raise insufficient_balance()

        now = utcnow()
        wallet.balance -= amount
        wallet.updated_at = now
        payment = PaymentEntity(
            order_id=order_id,
            user_id=customer_user_id,
            amount=amount,
            status="APPROVED",
            remaining_balance=wallet.balance,
            created_at=now,
        )
        self.session.add(payment)
        try:
            self.session.commit()
        except IntegrityError:
            self.session.rollback()
            existing = self._find_payment_by_order(order_id)
            if existing is not None:
                log.info("Recovered concurrent unique collision for order=%s payment=%s", order_id, existing.id)
                return existing
            raise

        log.info(
            "Payment approved payment=%s order=%s user=%s amount=%s remainingBalance=%s",
            payment.id,
            order_id,
            customer_user_id,
            amount,
            payment.remaining_balance,
        )
        return payment
