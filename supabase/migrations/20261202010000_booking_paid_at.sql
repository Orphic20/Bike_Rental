-- Preserve the exact time a booking payment is accepted.
alter table public.bookings
  add column if not exists paid_at timestamptz;

-- Existing paid bookings predate this field; use their last update as the
-- closest available historical payment timestamp.
update public.bookings
set paid_at = coalesce(updated_at, created_at)
where payment_status = 'paid'
  and paid_at is null;

create index if not exists bookings_paid_at_idx
  on public.bookings (paid_at);
