-- Cash bookings (paid at the studio) can be marked paid, which unlocks
-- their final files. Any balance still recorded is booked as a payment.
alter table public.bookings
  add column paid_in_person_at timestamptz,
  add column paid_in_person_by uuid references public.profiles (id);

comment on column public.bookings.paid_in_person_at is
  'Cash bookings only: when staff marked it paid at the studio.';

-- Marks a cash booking paid (and optionally done). Records the remaining
-- balance, if any, as a payment by p_method. Returns that payment's id and
-- amount (null and 0 when nothing was owed on the site). Raises
-- already_paid if someone marked it first.
create function public.mark_paid_in_person(
  p_booking uuid,
  p_actor uuid,
  p_method public.payment_method,
  p_complete boolean
)
returns table (payment_id uuid, amount_cents integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
  p public.payments;
begin
  if p_method = 'square' then
    raise exception 'invalid_method' using errcode = 'P0001';
  end if;
  select * into b from public.bookings where id = p_booking for update;
  if not found or not b.pay_in_person or b.status not in ('confirmed', 'completed') then
    raise exception 'not_payable' using errcode = 'P0001';
  end if;
  if b.paid_in_person_at is not null then
    raise exception 'already_paid' using errcode = 'P0001';
  end if;

  if not b.quote_required and b.balance_cents > 0 then
    insert into public.payments (booking_id, amount_cents, currency, status, method, recorded_by, note)
    values (b.id, b.balance_cents, b.currency, 'completed', p_method, p_actor, 'Paid at the studio')
    returning * into p;
    perform private.refresh_amount_paid(b.id);
  end if;

  update public.bookings
     set paid_in_person_at = now(),
         paid_in_person_by = p_actor,
         quote_required = false,
         status = case when p_complete then 'completed'::public.booking_status else status end
   where id = b.id;

  return query select p.id, coalesce(p.amount_cents, 0);
end;
$$;

revoke all on function public.mark_paid_in_person(uuid, uuid, public.payment_method, boolean)
  from public, anon, authenticated;
grant execute on function public.mark_paid_in_person(uuid, uuid, public.payment_method, boolean)
  to service_role;
