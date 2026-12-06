-- Separate owner approval from payment and bike release.
alter table public.bookings
  add column if not exists reservation_confirmed_at timestamptz,
  add column if not exists reservation_confirmed_by uuid references public.users(id);

create index if not exists bookings_reservation_confirmed_at_idx
  on public.bookings (reservation_confirmed_at);
