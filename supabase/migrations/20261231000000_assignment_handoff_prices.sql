-- How work is shared out across the team.
--
--   * A calendar session needs ONE person from the service's team, not all
--     of them. The app works out who is free (Google Calendar plus sessions
--     here) and passes them in; the hold goes to whichever of them has the
--     fewest upcoming sessions, so work is spread evenly.
--   * Whoever runs a session (or an admin) can offer it to the team; any
--     other team member who is free can take it.
--   * Paid requests (no time slot) are claimed first come, first served.
--   * Admins can change the final price of a booked session.

-- ---------------------------------------------------------------------------
-- One person per session
-- ---------------------------------------------------------------------------

drop function public.create_booking_hold(uuid, uuid, public.payment_option, timestamptz, integer, text, integer, uuid[]);

-- Creates a pending booking with server-computed prices. For slot services
-- it reserves one of p_staff (team members of this service the app found
-- free), trying the least busy first. Raises exclusion_violation (23P01)
-- when none of them can be reserved.
create function public.create_booking_hold(
  p_customer uuid,
  p_service uuid,
  p_option public.payment_option,
  p_starts_at timestamptz default null,
  p_hours integer default null,
  p_notes text default null,
  p_hold_minutes integer default 15,
  p_addons uuid[] default '{}',
  p_staff uuid[] default '{}'
)
returns public.bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  svc public.services;
  b public.bookings;
  base integer;
  extras integer;
  total integer;
  minutes integer;
  wanted integer;
  found_addons integer;
  candidate uuid;
  assigned boolean := false;
begin
  perform public.expire_stale_holds();

  select * into svc from public.services where id = p_service and is_active;
  if not found then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;

  if svc.scheduling = 'slot' and p_starts_at is null then
    raise exception 'start_time_required' using errcode = 'P0001';
  end if;
  if svc.scheduling = 'slot' and p_starts_at < now() + interval '2 hours' then
    raise exception 'too_soon' using errcode = 'P0001';
  end if;

  if svc.pricing = 'hourly' then
    if p_hours is null or p_hours < svc.min_hours
       or (svc.max_hours is not null and p_hours > svc.max_hours) then
      raise exception 'invalid_hours' using errcode = 'P0001';
    end if;
    base := svc.price_cents * p_hours;
    minutes := p_hours * 60;
  elsif svc.pricing = 'flat' then
    base := svc.price_cents;
    minutes := svc.duration_minutes;
  else
    base := svc.fixed_deposit_cents;
  end if;

  -- Add-ons must belong to this service and be on sale.
  wanted := coalesce(cardinality(array(select distinct unnest(p_addons))), 0);
  select count(*), coalesce(sum(price_cents), 0) into found_addons, extras
    from public.service_addons
   where id = any (p_addons) and service_id = svc.id and is_active;
  if found_addons <> wanted then
    raise exception 'invalid_addons' using errcode = 'P0001';
  end if;
  total := base + extras;

  insert into public.bookings (
    customer_id, service_id, starts_at, ends_at, hours, payment_option,
    total_cents, deposit_cents, quote_required, hold_expires_at, notes
  )
  values (
    p_customer, svc.id,
    case when svc.scheduling = 'slot' then p_starts_at end,
    case when svc.scheduling = 'slot' then p_starts_at + make_interval(mins => minutes) end,
    case when svc.pricing = 'hourly' then p_hours end,
    case
      when svc.pricing = 'quote' or not svc.allow_pay_in_full then 'deposit'::public.payment_option
      else p_option
    end,
    total,
    least(total, coalesce(svc.fixed_deposit_cents, ceil(total * svc.deposit_percent / 100.0)::integer)),
    svc.pricing = 'quote',
    now() + make_interval(mins => p_hold_minutes),
    p_notes
  )
  returning * into b;

  insert into public.booking_addons (booking_id, addon_id, name, price_cents)
  select b.id, a.id, a.name, a.price_cents
    from public.service_addons a
   where a.id = any (p_addons);

  if svc.scheduling = 'slot' then
    -- Only people still on this service's team, least busy first.
    for candidate in
      select ss.staff_id
        from public.service_staff ss
        join public.profiles p on p.id = ss.staff_id and p.is_active
       where ss.service_id = svc.id
         and ss.staff_id = any (p_staff)
       order by (
         select count(*)
           from public.booking_staff bs
           join public.bookings ob on ob.id = bs.booking_id
          where bs.staff_id = ss.staff_id
            and bs.active
            and upper(bs.during) > now()
            and ob.status in ('pending_payment', 'confirmed')
       ), random()
    loop
      begin
        insert into public.booking_staff (booking_id, staff_id, during)
        values (b.id, candidate, tstzrange(b.starts_at, b.ends_at, '[)'));
        assigned := true;
        exit;
      exception when exclusion_violation then
        -- Taken a moment ago by another booking; try the next person.
        null;
      end;
    end loop;
    if not assigned then
      raise exception 'slot_unavailable' using errcode = '23P01';
    end if;
  end if;

  return b;
end;
$$;

revoke all on function public.create_booking_hold(uuid, uuid, public.payment_option, timestamptz, integer, text, integer, uuid[], uuid[])
  from public, anon, authenticated;
grant execute on function public.create_booking_hold(uuid, uuid, public.payment_option, timestamptz, integer, text, integer, uuid[], uuid[])
  to service_role;

-- ---------------------------------------------------------------------------
-- Offering a session to the team
-- ---------------------------------------------------------------------------

alter table public.booking_staff
  add column offered_at timestamptz,
  add column offered_by uuid references public.profiles (id);

comment on column public.booking_staff.offered_at is
  'Set while this person''s place on the session is offered to the rest of the team.';

-- Hands an offered session to p_staff. Returns the person who gave it up.
-- Raises exclusion_violation (23P01) if p_staff already has a session then.
create function public.take_offered_session(p_booking uuid, p_staff uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  taken public.booking_staff;
  b public.bookings;
begin
  if not exists (
    select 1 from public.profiles
     where id = p_staff and is_active and role in ('employee', 'admin')
  ) then
    raise exception 'not_team' using errcode = 'P0001';
  end if;

  select * into b from public.bookings where id = p_booking;
  if not found or b.status <> 'confirmed' or b.starts_at <= now() then
    raise exception 'not_offered' using errcode = 'P0001';
  end if;

  select * into taken from public.booking_staff
   where booking_id = p_booking and offered_at is not null and active
   order by offered_at
   limit 1
   for update skip locked;
  if not found then
    raise exception 'not_offered' using errcode = 'P0001';
  end if;
  if taken.staff_id = p_staff or exists (
    select 1 from public.booking_staff where booking_id = p_booking and staff_id = p_staff
  ) then
    raise exception 'already_on_session' using errcode = 'P0001';
  end if;

  update public.booking_staff
     set staff_id = p_staff, offered_at = null, offered_by = null, google_event_id = null
   where booking_id = p_booking and staff_id = taken.staff_id;
  return taken.staff_id;
end;
$$;

revoke all on function public.take_offered_session(uuid, uuid) from public, anon, authenticated;
grant execute on function public.take_offered_session(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Claiming paid requests
-- ---------------------------------------------------------------------------

alter table public.bookings
  add column claimed_by uuid references public.profiles (id),
  add column claimed_at timestamptz;

comment on column public.bookings.claimed_by is
  'Requests only: the team member who took the work (first come, first served).';

create index bookings_claimed_by_idx on public.bookings (claimed_by);

-- Claims an unclaimed paid request for p_staff. Only one caller can win.
create function public.claim_request(p_booking uuid, p_staff uuid)
returns public.bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
begin
  if not exists (
    select 1 from public.profiles
     where id = p_staff and is_active and role in ('employee', 'admin')
  ) then
    raise exception 'not_team' using errcode = 'P0001';
  end if;

  update public.bookings
     set claimed_by = p_staff, claimed_at = now()
   where id = p_booking
     and starts_at is null
     and status in ('confirmed', 'completed')
     and claimed_by is null
  returning * into b;
  if not found then
    raise exception 'already_claimed' using errcode = 'P0001';
  end if;
  return b;
end;
$$;

revoke all on function public.claim_request(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_request(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Admin price changes
-- ---------------------------------------------------------------------------

-- Sets the final price of a booked session or request. It can't go below
-- what has been paid (refunds happen in Square). Also settles a pending quote.
create function public.set_booking_price(p_booking uuid, p_total_cents integer)
returns public.bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where id = p_booking for update;
  if not found or b.status not in ('confirmed', 'completed') then
    raise exception 'not_priceable' using errcode = 'P0001';
  end if;
  if p_total_cents is null or p_total_cents < b.amount_paid_cents then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  update public.bookings
     set total_cents = p_total_cents,
         quoted_at = case when quote_required then now() else quoted_at end,
         quote_required = false
   where id = p_booking
  returning * into b;
  return b;
end;
$$;

revoke all on function public.set_booking_price(uuid, integer) from public, anon, authenticated;
grant execute on function public.set_booking_price(uuid, integer) to service_role;
