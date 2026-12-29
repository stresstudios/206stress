-- Cash bookings an admin adds by hand. Money is handled in person at the
-- studio, so these carry no price on the site: they exist so the team gets
-- alerts and calendar events and the client gets a confirmation and reminder.

alter table public.bookings
  add column pay_in_person boolean not null default false,
  add column created_by uuid references public.profiles (id);

comment on column public.bookings.pay_in_person is
  'Added by an admin for a cash client. Paid and invoiced in person; nothing is charged online.';

-- Books a confirmed session for an existing, active account. p_staff are
-- the team members the app found free; the least busy of them is assigned.
-- Raises exclusion_violation (23P01) when none of them can be reserved.
create function public.create_manual_booking(
  p_customer uuid,
  p_service uuid,
  p_starts_at timestamptz,
  p_hours integer,
  p_notes text,
  p_staff uuid[],
  p_created_by uuid
)
returns public.bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  svc public.services;
  b public.bookings;
  minutes integer;
  candidate uuid;
  assigned boolean := false;
begin
  if not exists (
    select 1 from public.profiles
     where id = p_created_by and is_active and role = 'admin'
  ) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.profiles where id = p_customer and is_active) then
    raise exception 'customer_not_found' using errcode = 'P0001';
  end if;

  select * into svc from public.services
   where id = p_service and is_active and scheduling = 'slot';
  if not found then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;
  if p_starts_at is null or p_starts_at <= now() then
    raise exception 'in_the_past' using errcode = 'P0001';
  end if;

  if svc.pricing = 'hourly' then
    if p_hours is null or p_hours < 1 or p_hours > 24 then
      raise exception 'invalid_hours' using errcode = 'P0001';
    end if;
    minutes := p_hours * 60;
  else
    minutes := svc.duration_minutes;
  end if;

  insert into public.bookings (
    customer_id, service_id, starts_at, ends_at, hours, payment_option,
    total_cents, deposit_cents, quote_required, status, confirmed_at, notes,
    pay_in_person, created_by
  )
  values (
    p_customer, svc.id, p_starts_at, p_starts_at + make_interval(mins => minutes),
    case when svc.pricing = 'hourly' then p_hours end,
    'full', 0, 0, false, 'confirmed', now(), p_notes,
    true, p_created_by
  )
  returning * into b;

  for candidate in
    select p.id
      from public.profiles p
     where p.id = any (p_staff)
       and p.is_active
       and p.role in ('employee', 'admin')
     order by (
       select count(*)
         from public.booking_staff bs
         join public.bookings ob on ob.id = bs.booking_id
        where bs.staff_id = p.id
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
      null;
    end;
  end loop;
  if not assigned then
    raise exception 'slot_unavailable' using errcode = '23P01';
  end if;

  return b;
end;
$$;

revoke all on function public.create_manual_booking(uuid, uuid, timestamptz, integer, text, uuid[], uuid)
  from public, anon, authenticated;
grant execute on function public.create_manual_booking(uuid, uuid, timestamptz, integer, text, uuid[], uuid)
  to service_role;
