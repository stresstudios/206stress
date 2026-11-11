-- Stress Studios booking platform: roles, catalogue, bookings, payments.
--
-- Access model
--   * Browser clients (anon / authenticated) get read access through RLS and
--     may edit only their own name and phone number.
--   * Every state change that matters (holds, payments, confirmation, role
--     changes, calendar tokens) goes through the Next.js server using the
--     service-role key, or through the SECURITY DEFINER functions below.

create extension if not exists btree_gist;

create schema if not exists private;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.user_role as enum ('customer', 'employee', 'admin');
create type public.booking_status as enum (
  'pending_payment', 'confirmed', 'completed', 'cancelled', 'expired'
);
create type public.payment_option as enum ('deposit', 'full');
create type public.payment_status as enum ('pending', 'completed', 'failed', 'cancelled');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role public.user_role not null default 'customer',
  full_name text,
  email text,
  phone text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.services (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  duration_minutes integer not null check (duration_minutes > 0),
  price_cents integer not null check (price_cents >= 0),
  deposit_percent integer not null default 50 check (deposit_percent between 1 and 100),
  -- Padding kept free on both sides of every busy block for this service.
  buffer_minutes integer not null default 0 check (buffer_minutes >= 0),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Staff who must ALL be free for a service to be bookable.
create table public.service_staff (
  service_id uuid not null references public.services (id) on delete cascade,
  staff_id uuid not null,
  primary key (service_id, staff_id),
  constraint service_staff_staff_id_fkey
    foreign key (staff_id) references public.profiles (id) on delete cascade
);

-- Opening hours in the studio's local time zone. No row = closed that day.
create table public.studio_hours (
  weekday smallint primary key check (weekday between 0 and 6), -- 0 = Sunday
  opens time not null,
  closes time not null,
  check (opens < closes)
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null,
  service_id uuid not null references public.services (id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status public.booking_status not null default 'pending_payment',
  payment_option public.payment_option not null,
  total_cents integer not null check (total_cents >= 0),
  deposit_cents integer not null check (deposit_cents >= 0),
  amount_paid_cents integer not null default 0,
  currency text not null default 'USD',
  -- A pending booking holds its slot until this time.
  hold_expires_at timestamptz,
  notes text,
  confirmed_at timestamptz,
  lark_record_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  constraint bookings_customer_id_fkey
    foreign key (customer_id) references public.profiles (id)
);

create index bookings_customer_idx on public.bookings (customer_id);
create index bookings_starts_at_idx on public.bookings (starts_at);
create index bookings_pending_hold_idx on public.bookings (hold_expires_at)
  where status = 'pending_payment';

-- One row per staff member assigned to a booking. The exclusion constraint is
-- the last line of defence against double-booking: two active rows for the
-- same person can never overlap, whatever the application layer does.
create table public.booking_staff (
  booking_id uuid not null references public.bookings (id) on delete cascade,
  staff_id uuid not null,
  during tstzrange not null,
  active boolean not null default true,
  google_event_id text,
  primary key (booking_id, staff_id),
  constraint booking_staff_staff_id_fkey
    foreign key (staff_id) references public.profiles (id),
  constraint booking_staff_no_overlap
    exclude using gist (staff_id with =, during with &&) where (active)
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  square_payment_id text not null unique,
  square_order_id text,
  amount_cents integer not null check (amount_cents >= 0),
  currency text not null default 'USD',
  status public.payment_status not null default 'pending',
  receipt_url text,
  raw jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index payments_booking_idx on public.payments (booking_id);

-- Google OAuth tokens, encrypted by the app (AES-256-GCM) before storage.
-- No RLS policies: only the service role can read this table.
create table public.staff_calendar_connections (
  staff_id uuid primary key references public.profiles (id) on delete cascade,
  google_email text not null,
  calendar_ids text[] not null default '{primary}',
  refresh_token_enc text not null,
  access_token_enc text,
  access_token_expires_at timestamptz,
  is_active boolean not null default true,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Idempotency ledger for inbound webhooks (Square, Lark).
create table public.webhook_events (
  provider text not null,
  event_id text not null,
  event_type text,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);

-- ---------------------------------------------------------------------------
-- Housekeeping triggers
-- ---------------------------------------------------------------------------
create function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_touch before update on public.profiles
  for each row execute function private.touch_updated_at();
create trigger services_touch before update on public.services
  for each row execute function private.touch_updated_at();
create trigger bookings_touch before update on public.bookings
  for each row execute function private.touch_updated_at();
create trigger payments_touch before update on public.payments
  for each row execute function private.touch_updated_at();
create trigger staff_calendar_connections_touch before update on public.staff_calendar_connections
  for each row execute function private.touch_updated_at();

-- Every new auth user gets a customer profile. The role is never taken from
-- user-supplied metadata; promotions happen through the admin UI or SQL.
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, new.raw_user_meta_data ->> 'full_name')
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- A booking that stops occupying its slot releases its staff, and re-takes
-- them if it is revived. Reviving raises exclusion_violation when the slot
-- has since been given to someone else.
create function private.sync_booking_staff_active()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  occupies boolean := new.status in ('pending_payment', 'confirmed', 'completed');
begin
  update public.booking_staff
     set active = occupies
   where booking_id = new.id
     and active is distinct from occupies;
  return new;
end;
$$;

create trigger bookings_sync_staff
  after update of status on public.bookings
  for each row
  when (old.status is distinct from new.status)
  execute function private.sync_booking_staff_active();

-- ---------------------------------------------------------------------------
-- Role helper for RLS
-- ---------------------------------------------------------------------------
create function private.has_role(variadic roles public.user_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.profiles p
     where p.id = (select auth.uid())
       and p.is_active
       and p.role = any (roles)
  );
$$;

grant usage on schema private to anon, authenticated;
revoke all on all functions in schema private from public;
grant execute on function private.has_role(public.user_role[]) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Booking lifecycle (service role only)
-- ---------------------------------------------------------------------------
create function public.expire_stale_holds()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  update public.bookings
     set status = 'expired'
   where status = 'pending_payment'
     and hold_expires_at < now();
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Atomically creates a pending booking and reserves every required staff
-- member. Raises exclusion_violation (23P01) if any of them is already taken.
-- Prices are always computed here from the service row, never from the client.
create function public.create_booking_hold(
  p_customer uuid,
  p_service uuid,
  p_starts_at timestamptz,
  p_option public.payment_option,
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
  n integer;
begin
  perform public.expire_stale_holds();

  select * into svc from public.services where id = p_service and is_active;
  if not found then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;

  insert into public.bookings (
    customer_id, service_id, starts_at, ends_at, payment_option,
    total_cents, deposit_cents, hold_expires_at, notes
  )
  values (
    p_customer, svc.id, p_starts_at,
    p_starts_at + make_interval(mins => svc.duration_minutes),
    p_option,
    svc.price_cents,
    ceil(svc.price_cents * svc.deposit_percent / 100.0)::integer,
    now() + make_interval(mins => p_hold_minutes),
    p_notes
  )
  returning * into b;

  insert into public.booking_staff (booking_id, staff_id, during)
  select b.id, ss.staff_id, tstzrange(b.starts_at, b.ends_at, '[)')
    from public.service_staff ss
    join public.profiles p on p.id = ss.staff_id and p.is_active
   where ss.service_id = svc.id;
  get diagnostics n = row_count;

  if n = 0 then
    raise exception 'service_has_no_staff' using errcode = 'P0001';
  end if;

  return b;
end;
$$;

-- Records a Square payment and, once enough has been paid, confirms the
-- booking. Called from the Square webhook only, so a booking is never
-- finalised on the browser's word.
--
-- Returns one of:
--   unknown_booking    no such booking
--   duplicate          this payment was already recorded as completed
--   recorded           stored, but the amount required is not yet covered
--   confirmed          this call moved the booking to confirmed
--   already_confirmed  booking was confirmed before this call
--   conflict           paid, but the booking was cancelled or its slot was
--                      re-sold after the hold lapsed; needs a manual refund
create function public.record_square_payment(
  p_booking uuid,
  p_square_payment_id text,
  p_status public.payment_status,
  p_amount_cents integer,
  p_currency text,
  p_order_id text default null,
  p_receipt_url text default null,
  p_raw jsonb default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
  paid integer;
  required integer;
  previous public.payment_status;
begin
  select * into b from public.bookings where id = p_booking for update;
  if not found then
    return 'unknown_booking';
  end if;

  -- Square re-sends payment.updated for a completed payment (for example
  -- when fees settle). Nothing changes for us, so report it as a duplicate
  -- and let the caller skip notifications.
  select status into previous from public.payments
   where square_payment_id = p_square_payment_id;
  if previous = 'completed' then
    return 'duplicate';
  end if;

  insert into public.payments as p (
    booking_id, square_payment_id, square_order_id, amount_cents, currency,
    status, receipt_url, raw
  )
  values (
    p_booking, p_square_payment_id, p_order_id, p_amount_cents, p_currency,
    p_status, p_receipt_url, p_raw
  )
  on conflict (square_payment_id) do update
     set -- Square can deliver events out of order; never downgrade a
         -- completed payment.
         status = case when p.status = 'completed' then p.status else excluded.status end,
         amount_cents = excluded.amount_cents,
         square_order_id = coalesce(excluded.square_order_id, p.square_order_id),
         receipt_url = coalesce(excluded.receipt_url, p.receipt_url),
         raw = coalesce(excluded.raw, p.raw);

  select coalesce(sum(amount_cents), 0) into paid
    from public.payments
   where booking_id = p_booking and status = 'completed';

  update public.bookings set amount_paid_cents = paid where id = p_booking;

  required := case b.payment_option
                when 'deposit' then b.deposit_cents
                else b.total_cents
              end;

  if paid < required then
    return 'recorded';
  end if;
  if b.status in ('confirmed', 'completed') then
    return 'already_confirmed';
  end if;
  if b.status = 'cancelled' then
    return 'conflict';
  end if;

  begin
    update public.bookings
       set status = 'confirmed', confirmed_at = now(), hold_expires_at = null
     where id = p_booking;
    return 'confirmed';
  exception when exclusion_violation then
    return 'conflict';
  end;
end;
$$;

-- Slots already taken inside the platform, per staff member. Merged with
-- Google Calendar free/busy by the availability engine.
create function public.get_staff_busy(
  p_staff uuid[],
  p_from timestamptz,
  p_to timestamptz
)
returns table (staff_id uuid, starts_at timestamptz, ends_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select bs.staff_id, lower(bs.during), upper(bs.during)
    from public.booking_staff bs
    join public.bookings b on b.id = bs.booking_id
   where bs.staff_id = any (p_staff)
     and bs.active
     and bs.during && tstzrange(p_from, p_to, '[)')
     and (
       b.status in ('confirmed', 'completed')
       or (b.status = 'pending_payment' and b.hold_expires_at > now())
     );
$$;

revoke all on function public.expire_stale_holds() from public, anon, authenticated;
revoke all on function public.create_booking_hold(uuid, uuid, timestamptz, public.payment_option, text, integer)
  from public, anon, authenticated;
revoke all on function public.record_square_payment(uuid, text, public.payment_status, integer, text, text, text, jsonb)
  from public, anon, authenticated;
revoke all on function public.get_staff_busy(uuid[], timestamptz, timestamptz)
  from public, anon, authenticated;

grant execute on function public.expire_stale_holds() to service_role;
grant execute on function public.create_booking_hold(uuid, uuid, timestamptz, public.payment_option, text, integer)
  to service_role;
grant execute on function public.record_square_payment(uuid, text, public.payment_status, integer, text, text, text, jsonb)
  to service_role;
grant execute on function public.get_staff_busy(uuid[], timestamptz, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- Privileges and row level security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.services enable row level security;
alter table public.service_staff enable row level security;
alter table public.studio_hours enable row level security;
alter table public.bookings enable row level security;
alter table public.booking_staff enable row level security;
alter table public.payments enable row level security;
alter table public.staff_calendar_connections enable row level security;
alter table public.webhook_events enable row level security;

-- Start from nothing so column-level grants below are the whole story.
revoke all on
  public.profiles, public.services, public.service_staff, public.studio_hours,
  public.bookings, public.booking_staff, public.payments,
  public.staff_calendar_connections, public.webhook_events
from anon, authenticated;

grant all on
  public.profiles, public.services, public.service_staff, public.studio_hours,
  public.bookings, public.booking_staff, public.payments,
  public.staff_calendar_connections, public.webhook_events
to service_role;

grant select on public.services, public.studio_hours to anon, authenticated;
grant select on public.profiles, public.service_staff, public.bookings,
  public.booking_staff, public.payments to authenticated;
-- Users can edit their name and phone, and nothing else: `role` and
-- `is_active` are not grantable columns, so no policy mistake can leak them.
grant update (full_name, phone) on public.profiles to authenticated;
grant insert, update, delete on public.services, public.service_staff, public.studio_hours
  to authenticated;

-- profiles
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.has_role('employee', 'admin')));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- catalogue: public read, admin write
create policy services_select on public.services for select to anon, authenticated
  using (is_active or (select private.has_role('employee', 'admin')));
create policy services_admin_insert on public.services for insert to authenticated
  with check ((select private.has_role('admin')));
create policy services_admin_update on public.services for update to authenticated
  using ((select private.has_role('admin')))
  with check ((select private.has_role('admin')));
create policy services_admin_delete on public.services for delete to authenticated
  using ((select private.has_role('admin')));

create policy studio_hours_select on public.studio_hours for select to anon, authenticated
  using (true);
create policy studio_hours_admin_insert on public.studio_hours for insert to authenticated
  with check ((select private.has_role('admin')));
create policy studio_hours_admin_update on public.studio_hours for update to authenticated
  using ((select private.has_role('admin')))
  with check ((select private.has_role('admin')));
create policy studio_hours_admin_delete on public.studio_hours for delete to authenticated
  using ((select private.has_role('admin')));

create policy service_staff_select on public.service_staff for select to authenticated
  using ((select private.has_role('employee', 'admin')));
create policy service_staff_admin_insert on public.service_staff for insert to authenticated
  with check ((select private.has_role('admin')));
create policy service_staff_admin_delete on public.service_staff for delete to authenticated
  using ((select private.has_role('admin')));

-- bookings and payments: customers see their own, staff see everything.
-- There are deliberately no write policies; writes go through the server.
create policy bookings_select on public.bookings for select to authenticated
  using (
    customer_id = (select auth.uid())
    or (select private.has_role('employee', 'admin'))
  );

create policy booking_staff_select on public.booking_staff for select to authenticated
  using ((select private.has_role('employee', 'admin')));

create policy payments_select on public.payments for select to authenticated
  using (
    (select private.has_role('employee', 'admin'))
    or exists (
      select 1 from public.bookings b
       where b.id = payments.booking_id
         and b.customer_id = (select auth.uid())
    )
  );
