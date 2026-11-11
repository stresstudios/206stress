-- Pricing models for the 2026 price list.
--
-- Services are no longer all "fixed length, fixed price":
--   hourly  price_cents is the hourly rate; the customer picks a number of
--           hours between min_hours and max_hours (tracking, podcast, photo).
--   flat    price_cents is the whole price (mastering, music videos).
--   quote   only a fixed deposit is charged online; the team quotes the final
--           price afterwards (mixing, reels).
--
-- And not every service takes a calendar slot:
--   slot     booked against the consolidated team calendar.
--   request  no time is picked online; the customer describes the project,
--            pays, and the team follows up to arrange it.

create type public.service_pricing as enum ('hourly', 'flat', 'quote');
create type public.service_scheduling as enum ('slot', 'request');

alter table public.services
  add column pricing public.service_pricing not null default 'flat',
  add column scheduling public.service_scheduling not null default 'slot',
  add column min_hours integer not null default 1 check (min_hours >= 1),
  add column max_hours integer not null default 8,
  -- A set amount charged up front instead of deposit_percent of the total.
  add column fixed_deposit_cents integer check (fixed_deposit_cents >= 0),
  -- Bullet points shown to customers under the price.
  add column details text[] not null default '{}',
  add constraint services_hours_range check (max_hours >= min_hours),
  add constraint services_hourly_needs_slot
    check (pricing <> 'hourly' or scheduling = 'slot'),
  add constraint services_quote_shape
    check (pricing <> 'quote' or (scheduling = 'request' and fixed_deposit_cents is not null));

alter table public.bookings
  alter column starts_at drop not null,
  alter column ends_at drop not null,
  add column hours integer,
  -- True when total_cents is only the deposit and the real price is pending.
  add column quote_required boolean not null default false,
  add constraint bookings_times_together check ((starts_at is null) = (ends_at is null));

drop function public.create_booking_hold(uuid, uuid, timestamptz, public.payment_option, text, integer);

-- Creates a pending booking with server-computed prices. For slot services it
-- also reserves every required staff member, raising exclusion_violation
-- (23P01) if any of them is already taken.
create function public.create_booking_hold(
  p_customer uuid,
  p_service uuid,
  p_option public.payment_option,
  p_starts_at timestamptz default null,
  p_hours integer default null,
  p_notes text default null,
  p_hold_minutes integer default 15
)
returns public.bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  svc public.services;
  b public.bookings;
  total integer;
  minutes integer;
  n integer;
begin
  perform public.expire_stale_holds();

  select * into svc from public.services where id = p_service and is_active;
  if not found then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;

  if svc.scheduling = 'slot' and p_starts_at is null then
    raise exception 'start_time_required' using errcode = 'P0001';
  end if;

  if svc.pricing = 'hourly' then
    if p_hours is null or p_hours < svc.min_hours or p_hours > svc.max_hours then
      raise exception 'invalid_hours' using errcode = 'P0001';
    end if;
    total := svc.price_cents * p_hours;
    minutes := p_hours * 60;
  elsif svc.pricing = 'flat' then
    total := svc.price_cents;
    minutes := svc.duration_minutes;
  else
    total := svc.fixed_deposit_cents;
  end if;

  insert into public.bookings (
    customer_id, service_id, starts_at, ends_at, hours, payment_option,
    total_cents, deposit_cents, quote_required, hold_expires_at, notes
  )
  values (
    p_customer, svc.id,
    case when svc.scheduling = 'slot' then p_starts_at end,
    case when svc.scheduling = 'slot' then p_starts_at + make_interval(mins => minutes) end,
    case when svc.pricing = 'hourly' then p_hours end,
    case when svc.pricing = 'quote' then 'deposit'::public.payment_option else p_option end,
    total,
    least(total, coalesce(svc.fixed_deposit_cents, ceil(total * svc.deposit_percent / 100.0)::integer)),
    svc.pricing = 'quote',
    now() + make_interval(mins => p_hold_minutes),
    p_notes
  )
  returning * into b;

  if svc.scheduling = 'slot' then
    insert into public.booking_staff (booking_id, staff_id, during)
    select b.id, ss.staff_id, tstzrange(b.starts_at, b.ends_at, '[)')
      from public.service_staff ss
      join public.profiles p on p.id = ss.staff_id and p.is_active
     where ss.service_id = svc.id;
    get diagnostics n = row_count;
    if n = 0 then
      raise exception 'service_has_no_staff' using errcode = 'P0001';
    end if;
  end if;

  return b;
end;
$$;

revoke all on function public.create_booking_hold(uuid, uuid, public.payment_option, timestamptz, integer, text, integer)
  from public, anon, authenticated;
grant execute on function public.create_booking_hold(uuid, uuid, public.payment_option, timestamptz, integer, text, integer)
  to service_role;
