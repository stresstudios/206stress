-- Hybrid 24/7 studio, optional session cap, deposit-only services, add-ons.
--
--   * The studio has no opening hours: any time is bookable when the team is
--     free and the start is at least two hours away. `studio_hours` goes.
--   * `max_hours` becomes optional. Null means no cap on session length;
--     admins can set or clear a cap from /admin.
--   * `allow_pay_in_full = false` takes only the deposit online, with the
--     balance collected after the work is delivered (mastering).
--   * Add-ons are optional paid extras chosen at checkout, such as rush mix
--     and master on a tracking session. Each booking keeps a copy of the
--     add-on's name and price as charged.

drop table public.studio_hours;

alter table public.services
  alter column max_hours drop not null,
  alter column max_hours drop default,
  add column allow_pay_in_full boolean not null default true,
  drop constraint services_hours_range,
  add constraint services_hours_range check (max_hours is null or max_hours >= min_hours);

create table public.service_addons (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services (id) on delete cascade,
  name text not null,
  description text,
  price_cents integer not null check (price_cents >= 0),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index service_addons_service_idx on public.service_addons (service_id);

create trigger service_addons_touch before update on public.service_addons
  for each row execute function private.touch_updated_at();

create table public.booking_addons (
  booking_id uuid not null references public.bookings (id) on delete cascade,
  addon_id uuid not null references public.service_addons (id),
  name text not null,
  price_cents integer not null,
  primary key (booking_id, addon_id)
);

alter table public.service_addons enable row level security;
alter table public.booking_addons enable row level security;

revoke all on public.service_addons, public.booking_addons from anon, authenticated;
grant all on public.service_addons, public.booking_addons to service_role;
grant select on public.service_addons to anon, authenticated;
grant insert, update, delete on public.service_addons to authenticated;
grant select on public.booking_addons to authenticated;

create policy service_addons_select on public.service_addons for select to anon, authenticated
  using (is_active or (select private.has_role('employee', 'admin')));
create policy service_addons_admin_insert on public.service_addons for insert to authenticated
  with check ((select private.has_role('admin')));
create policy service_addons_admin_update on public.service_addons for update to authenticated
  using ((select private.has_role('admin')))
  with check ((select private.has_role('admin')));
create policy service_addons_admin_delete on public.service_addons for delete to authenticated
  using ((select private.has_role('admin')));

create policy booking_addons_select on public.booking_addons for select to authenticated
  using (
    (select private.has_role('employee', 'admin'))
    or exists (
      select 1 from public.bookings b
       where b.id = booking_addons.booking_id
         and b.customer_id = (select auth.uid())
    )
  );

drop function public.create_booking_hold(uuid, uuid, public.payment_option, timestamptz, integer, text, integer);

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
  p_hold_minutes integer default 15,
  p_addons uuid[] default '{}'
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

revoke all on function public.create_booking_hold(uuid, uuid, public.payment_option, timestamptz, integer, text, integer, uuid[])
  from public, anon, authenticated;
grant execute on function public.create_booking_hold(uuid, uuid, public.payment_option, timestamptz, integer, text, integer, uuid[])
  to service_role;
