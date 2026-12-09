from datetime import date, time

import pytest
from pydantic import ValidationError

from bike_rental.lifecycle import SHOP_CLOSING_TIME, SHOP_OPENING_TIME
from bike_rental.models import BookingCreate, BookingItemCreate, PaymentMethod, RateSelected


def _payload(**overrides):
    body = {
        "bikes": [BookingItemCreate(bike_id="00000000-0000-0000-0000-000000000001")],
        "expected_pickup_date": date(2026, 11, 17),
        "expected_pickup_time": time(9, 30),
        "rate_selected": RateSelected.daily,
        "payment_method": PaymentMethod.cash,
        "waiver_version": "1.0",
    }
    body.update(overrides)
    return body


def test_booking_create_requires_pickup_time():
    payload = _payload()
    del payload["expected_pickup_time"]
    with pytest.raises(ValidationError):
        BookingCreate(**payload)


def test_shop_hours_cover_estimated_pickup_slots():
    assert SHOP_OPENING_TIME == time(8, 0)
    assert SHOP_CLOSING_TIME == time(19, 0)
    assert SHOP_OPENING_TIME <= time(9, 30) <= SHOP_CLOSING_TIME


def test_booking_create_limits_gcash_field_length():
    with pytest.raises(ValidationError):
        BookingCreate(**_payload(gcash_ref_no="1" * 65))


def test_weekly_starts_only_on_sunday_or_monday():
    from bike_rental.availability import weekly_start_ok

    # 2026-12-06 is a Sunday; check the full week.
    ok = [weekly_start_ok(date(2026, 12, 6 + i)) for i in range(7)]
    assert ok == [True, True, False, False, False, False, False]


@pytest.mark.parametrize("day, rejected", [(date(2026, 12, 9), True), (date(2026, 12, 7), False)])
def test_create_booking_rejects_weekly_off_day(day, rejected):
    from fastapi import HTTPException
    from bike_rental.routers.bookings import create_booking

    body = BookingCreate(**_payload(expected_pickup_date=day, rate_selected=RateSelected.weekly))
    # session=None: the weekly check must fire before any database work.
    with pytest.raises((HTTPException, AttributeError)) as caught:
        create_booking(body, user=None, session=None)
    assert (caught.type is HTTPException and "Sunday or Monday" in caught.value.detail) == rejected
