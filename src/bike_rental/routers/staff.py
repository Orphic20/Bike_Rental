"""Counter workflow: search, release, return, bike status changes."""

import uuid
from datetime import date, datetime, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException
from sqlalchemy import text
from sqlalchemy.exc import DataError, IntegrityError, OperationalError
from sqlmodel import or_, select

from bike_rental.auth import StaffUser
from bike_rental.availability import counter_closed_detail
from bike_rental.database import SessionDep
from bike_rental.lifecycle import rental_due_at
from bike_rental.models import (
    AuditLog,
    Bike,
    BikeStatus,
    Booking,
    BookingRead,
    BookingType,
    GcashVerify,
    PaymentMethod,
    PaymentStatus,
    Rental,
    RentalRead,
    RentalStatus,
    StaffBookingRead,
    User,
)
from bike_rental.routers.bookings import _to_read

router = APIRouter(prefix="/staff", tags=["staff"])


def _desk_fail_fast(session) -> None:
    """Don't wait on a locked row until Render's proxy 502s without CORS."""
    session.execute(text("SET LOCAL lock_timeout = '3s'"))
    session.execute(text("SET LOCAL statement_timeout = '10s'"))


def _http_for_db_wait(exc: OperationalError) -> HTTPException:
    orig = str(getattr(exc, "orig", exc)).lower()
    if "lock" in orig or "timeout" in orig or "canceling statement" in orig:
        return HTTPException(
            status_code=409,
            detail="The desk is busy — try again in a moment",
        )
    return HTTPException(
        status_code=503,
        detail="The database did not respond in time",
    )


@router.get("/bookings", response_model=list[StaffBookingRead])
def list_staff_bookings(
    user: StaffUser,
    session: SessionDep,
    q: str | None = None,
    tab: Literal["today", "outstanding"] | None = None,
) -> list[StaffBookingRead]:
    stmt = (
        select(Booking, User)
        .join(User, User.id == Booking.user_id)
        .order_by(
            Booking.expected_pickup_date,
            Booking.expected_pickup_time,
            Booking.created_at,
        )
    )
    if q and q.strip():
        term = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Booking.booking_ref.ilike(term),
                User.name.ilike(term),
                User.email.ilike(term),
            )
        )
    if tab == "today":
        stmt = stmt.where(Booking.expected_pickup_date == date.today())
    elif tab == "outstanding":
        stmt = stmt.where(
            Booking.id.in_(
                select(Rental.booking_id).where(
                    Rental.status.in_(
                        (RentalStatus.active, RentalStatus.overdue)
                    )
                )
            )
        )
    pairs = session.exec(stmt).all()
    if not pairs:
        return []
    rows = session.exec(
        select(Rental, Bike)
        .join(Bike, Bike.id == Rental.bike_id)
        .where(Rental.booking_id.in_([booking.id for booking, _ in pairs]))
        .order_by(Rental.id)
        ).all()

    grouped: dict[uuid.UUID, list[tuple[Rental, Bike]]] = {}
    for rental, bike in rows:
        grouped.setdefault(rental.booking_id, []).append((rental, bike))
    result = []
    for booking, customer in pairs:
        base = _to_read(booking, grouped.get(booking.id, []))
        result.append(
            StaffBookingRead(
                **base.model_dump(),
                customer_name=customer.name,
                customer_email=customer.email,
                gcash_ref_no=booking.gcash_ref_no,
                gcash_receipt_url=booking.gcash_receipt_url,
            )
        )
    return result


@router.post("/bookings/{booking_id}/confirm", response_model=BookingRead)
def confirm_reservation(
    booking_id: uuid.UUID,
    user: StaffUser,
    session: SessionDep,
) -> BookingRead:
    booking = session.exec(
        select(Booking).where(Booking.id == booking_id).with_for_update()
    ).first()
    if booking is None:
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.booking_type != BookingType.new:
        raise HTTPException(status_code=400, detail="Only reservations can be confirmed")
    if booking.payment_status in (
        PaymentStatus.cancelled,
        PaymentStatus.rejected,
        PaymentStatus.refunded,
    ):
        raise HTTPException(status_code=400, detail="This reservation is no longer active")

    rows = session.exec(
        select(Rental, Bike)
        .join(Bike, Bike.id == Rental.bike_id)
        .where(Rental.booking_id == booking.id)
        .order_by(Rental.id)
    ).all()
    if not rows or any(rental.status != RentalStatus.reserved for rental, _ in rows):
        raise HTTPException(
            status_code=400,
            detail="Only unreleased reservations can be confirmed",
        )
    if booking.reservation_confirmed_at is None:
        now = datetime.now(timezone.utc)
        booking.reservation_confirmed_at = now
        booking.reservation_confirmed_by = user.id
        booking.updated_at = now
        session.add(booking)
        session.add(
            AuditLog(
                actor_id=user.id,
                action="booking.confirmed",
                target_table="bookings",
                target_id=booking.id,
                details={"booking_ref": booking.booking_ref},
            )
        )
        session.commit()
        session.refresh(booking)
    return _to_read(booking, list(rows))


@router.post("/bookings/{booking_id}/release", response_model=BookingRead)
def release_booking(
    booking_id: uuid.UUID,
    user: StaffUser,
    session: SessionDep,
) -> BookingRead:
    _desk_fail_fast(session)
    try:
        booking = session.exec(
            select(Booking).where(Booking.id == booking_id).with_for_update()
        ).first()
        if booking is None:
            raise HTTPException(status_code=404, detail="Booking not found")
        if booking.reservation_confirmed_at is None:
            raise HTTPException(
                status_code=400,
                detail="Confirm the reservation before releasing bikes",
            )
        closed = counter_closed_detail(session)
        if closed:
            raise HTTPException(status_code=409, detail=closed)
        if booking.amount_paid != booking.total_price:
            raise HTTPException(status_code=400, detail="Booking is not fully paid")

        rows = session.exec(
            select(Rental, Bike)
            .join(Bike, Bike.id == Rental.bike_id)
            .where(Rental.booking_id == booking.id)
            .order_by(Rental.id)
            .with_for_update()
        ).all()
        if not rows:
            raise HTTPException(status_code=400, detail="Booking has no rentals")

        now = datetime.now(timezone.utc)
        due_at = rental_due_at(now, booking.rate_selected)

        for rental, bike in rows:
            if rental.status != RentalStatus.reserved:
                raise HTTPException(
                    status_code=400,
                    detail="Booking has already been released",
                )
            rental.released_at = now
            rental.due_at = due_at
            rental.status = RentalStatus.active
            rental.updated_at = now
            bike.status = BikeStatus.rented
            bike.updated_at = now

        booking.updated_at = now
        session.add(
            AuditLog(
                actor_id=user.id,
                action="booking.released",
                target_table="bookings",
                target_id=booking.id,
                details={
                    "booking_ref": booking.booking_ref,
                    "rental_ids": [str(rental.id) for rental, _ in rows],
                },
            )
        )
        session.commit()
    except HTTPException:
        raise
    except (IntegrityError, DataError) as exc:
        session.rollback()
        raise HTTPException(
            status_code=409,
            detail="Could not release these bikes",
        ) from exc
    except OperationalError as exc:
        session.rollback()
        raise _http_for_db_wait(exc) from exc

    session.refresh(booking)
    for rental, _ in rows:
        session.refresh(rental)
    return _to_read(booking, list(rows))


@router.post("/bookings/{booking_id}/reject", response_model=BookingRead)
def reject_booking(
    booking_id: uuid.UUID,
    user: StaffUser,
    session: SessionDep,
) -> BookingRead:
    _desk_fail_fast(session)
    try:
        booking = session.exec(
            select(Booking).where(Booking.id == booking_id).with_for_update()
        ).first()
        if booking is None:
            raise HTTPException(status_code=404, detail="Booking not found")
        if booking.booking_type != BookingType.new:
            raise HTTPException(
                status_code=400, detail="Only reservations can be rejected"
            )

        rows = session.exec(
            select(Rental, Bike)
            .join(Bike, Bike.id == Rental.bike_id)
            .where(Rental.booking_id == booking.id)
            .order_by(Rental.id)
            .with_for_update()
        ).all()
        if not rows:
            raise HTTPException(status_code=400, detail="Booking has no rentals")
        now = datetime.now(timezone.utc)
        previous_payment = booking.payment_status
        for rental, _bike in rows:
            if rental.status != RentalStatus.reserved:
                raise HTTPException(
                    status_code=400,
                    detail="Only unreleased reservations can be rejected",
                )
            rental.status = RentalStatus.cancelled
            rental.updated_at = now
        booking.payment_status = PaymentStatus.rejected
        booking.updated_at = now
        session.add(
            AuditLog(
                actor_id=user.id,
                action="booking.rejected",
                target_table="bookings",
                target_id=booking.id,
                details={
                    "booking_ref": booking.booking_ref,
                    "previous_payment_status": previous_payment.value,
                },
            )
        )
        session.commit()
    except HTTPException:
        raise
    except OperationalError as exc:
        session.rollback()
        raise _http_for_db_wait(exc) from exc

    session.refresh(booking)
    return _to_read(booking, list(rows))


@router.post("/rentals/{rental_id}/return", response_model=RentalRead)
def return_rental(
    rental_id: uuid.UUID,
    user: StaffUser,
    session: SessionDep,
) -> RentalRead:
    _desk_fail_fast(session)
    rental = session.get(Rental, rental_id)
    if not rental:
        raise HTTPException(status_code=404, detail="Rental not found")
    if rental.status not in (RentalStatus.active, RentalStatus.overdue):
        raise HTTPException(status_code=400, detail="Rental is not outstanding")

    bike = session.get(Bike, rental.bike_id)
    if bike is None:
        raise HTTPException(status_code=500, detail="Rental has no bike")
    closed = counter_closed_detail(session)
    if closed:
        raise HTTPException(status_code=409, detail=closed)
    if bike.status != BikeStatus.rented:
        raise HTTPException(status_code=400, detail="Bike is not rented")

    now = datetime.now(timezone.utc)
    rental.returned_at = now
    rental.status = RentalStatus.returned
    bike.status = BikeStatus.available

    session.add(rental)
    session.commit()
    session.refresh(rental)
    return RentalRead(
        id=rental.id,
        bike_id=rental.bike_id,
        bike_name=bike.name,
        bike_type=bike.type,
        bike_image_url=bike.image_url,
        bike_daily_rate=bike.daily_rate,
        bike_weekly_rate=bike.weekly_rate,
        released_at=rental.released_at,
        due_at=rental.due_at,
        returned_at=rental.returned_at,
        price=rental.price,
        status=rental.status,
    )


@router.get("/payments/pending", response_model=list[StaffBookingRead])
def list_pending_gcash(
    user: StaffUser,
    session: SessionDep,
) -> list[StaffBookingRead]:
    pairs = session.exec(
        select(Booking, User)
        .join(User, User.id == Booking.user_id)
        .where(Booking.payment_method == PaymentMethod.gcash)
        .where(Booking.payment_status == PaymentStatus.pending_verification)
        .order_by(Booking.created_at.desc())
    ).all()
    if not pairs:
        return []

    rows = session.exec(
        select(Rental, Bike)
        .join(Bike, Bike.id == Rental.bike_id)
        .where(Rental.booking_id.in_([booking.id for booking, _ in pairs]))
        .order_by(Rental.id)
    ).all()

    grouped: dict[uuid.UUID, list[tuple[Rental, Bike]]] = {}
    for rental, bike in rows:
        grouped.setdefault(rental.booking_id, []).append((rental, bike))

    result = []
    for booking, customer in pairs:
        base = _to_read(booking, grouped.get(booking.id, []))
        result.append(
            StaffBookingRead(
                **base.model_dump(),
                customer_name=customer.name,
                customer_email=customer.email,
                gcash_ref_no=booking.gcash_ref_no,
                gcash_receipt_url=booking.gcash_receipt_url,
            )
        )
    return result


@router.post("/payments/{booking_id}/verify", response_model=BookingRead)
def verify_gcash_payment(
    booking_id: uuid.UUID,
    body: GcashVerify,
    user: StaffUser,
    session: SessionDep,
) -> BookingRead:
    booking = session.get(Booking, booking_id)
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.payment_method != PaymentMethod.gcash:
        raise HTTPException(status_code=400, detail="Payment method is not gcash")
    if booking.payment_status != PaymentStatus.pending_verification:
        raise HTTPException(status_code=400, detail="Payment status is not pending verification")
    if booking.amount_paid != 0:
        raise HTTPException(status_code=400, detail="Amount paid is not 0")

    if body.decision == "accepted":
        booking.amount_paid = booking.total_price
        booking.payment_status = PaymentStatus.paid
        booking.paid_at = datetime.now(timezone.utc)
    else:
        booking.payment_status = PaymentStatus.rejected

    session.add(booking)
    session.commit()
    session.refresh(booking)
    rentals = session.exec(
        select(Rental, Bike)
        .join(Bike, Bike.id == Rental.bike_id)
        .where(Rental.booking_id == booking.id)
        .order_by(Rental.id)
    ).all()
    return _to_read(booking, list(rentals))