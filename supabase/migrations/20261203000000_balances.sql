-- Balances: paying what is left after the deposit, online or in person.
--
--   * Customers pay a remaining balance online through Square. That payment
--     is recorded by the same webhook and `record_square_payment` as the
--     deposit; nothing new is needed for it here beyond the balance column.
--   * Staff (employees and admins) can mark a balance as paid when the money
--     came in another way (cash, card at the studio, bank transfer). Those
--     rows sit in `payments` with a `method` other than 'square' and the
--     staff member who recorded them.
--   * Quote-priced work (mixing, reels) gets its final price set by staff,
--     which turns the rest of the quote into a balance.

create type public.payment_method as enum ('square', 'cash', 'card_in_person', 'transfer', 'other');

alter table public.payments
  alter column square_payment_id drop not null,
  add column method public.payment_method not null default 'square',
  add column recorded_by uuid,
  add column note text,
  add constraint payments_recorded_by_fkey
    foreign key (recorded_by) references public.profiles (id),
  -- Square rows always carry Square's id; manual rows never do.
  add constraint payments_method_source
    check ((method = 'square') = (square_payment_id is not null));

alter table public.bookings
  add column balance_cents integer generated always as (total_cents - amount_paid_cents) stored;

create index bookings_balance_idx on public.bookings (balance_cents)
  where balance_cents <> 0 or quote_required;

create function private.refresh_amount_paid(p_booking uuid)
returns integer
language sql
security definer
set search_path = ''
as $$
  update public.bookings b
     set amount_paid_cents = coalesce((
           select sum(p.amount_cents) from public.payments p
            where p.booking_id = b.id and p.status = 'completed'
         ), 0)
   where b.id = p_booking
  returning b.amount_paid_cents;
$$;

-- Records money taken outside the website against a booking's balance.
-- p_amount_cents null means "the whole balance". Raises:
--   not_payable     booking is not confirmed or completed
--   quote_pending   final price has not been set yet
--   nothing_due     balance is already zero
--   invalid_amount  amount is zero, negative, or more than the balance
create function public.record_manual_payment(
  p_booking uuid,
  p_actor uuid,
  p_method public.payment_method,
  p_amount_cents integer default null,
  p_note text default null
)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
  amount integer;
  p public.payments;
begin
  if p_method = 'square' then
    raise exception 'invalid_method' using errcode = 'P0001';
  end if;

  select * into b from public.bookings where id = p_booking for update;
  if not found or b.status not in ('confirmed', 'completed') then
    raise exception 'not_payable' using errcode = 'P0001';
  end if;
  if b.quote_required then
    raise exception 'quote_pending' using errcode = 'P0001';
  end if;
  if b.balance_cents <= 0 then
    raise exception 'nothing_due' using errcode = 'P0001';
  end if;

  amount := coalesce(p_amount_cents, b.balance_cents);
  if amount <= 0 or amount > b.balance_cents then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  insert into public.payments (booking_id, amount_cents, currency, status, method, recorded_by, note)
  values (b.id, amount, b.currency, 'completed', p_method, p_actor, nullif(trim(p_note), ''))
  returning * into p;

  perform private.refresh_amount_paid(b.id);
  return p;
end;
$$;

-- Reverses a manual payment entered by mistake. Square payments are refunded
-- in Square, never here. Returns the booking id, or null if there was
-- nothing to undo.
create function public.void_manual_payment(p_payment uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid;
begin
  update public.payments
     set status = 'cancelled'
   where id = p_payment and method <> 'square' and status = 'completed'
  returning booking_id into target;
  if target is null then
    return null;
  end if;
  perform 1 from public.bookings where id = target for update;
  perform private.refresh_amount_paid(target);
  return target;
end;
$$;

-- Sets the final price of quote-priced work. The deposit already paid counts
-- towards it, so the price cannot be lower than what has been paid.
create function public.set_quoted_price(p_booking uuid, p_total_cents integer)
returns public.bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where id = p_booking for update;
  if not found or not b.quote_required or b.status not in ('confirmed', 'completed') then
    raise exception 'not_quotable' using errcode = 'P0001';
  end if;
  if p_total_cents is null or p_total_cents < b.amount_paid_cents then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  update public.bookings
     set total_cents = p_total_cents, quote_required = false
   where id = p_booking
  returning * into b;
  return b;
end;
$$;

revoke all on function private.refresh_amount_paid(uuid) from public, anon, authenticated;
revoke all on function public.record_manual_payment(uuid, uuid, public.payment_method, integer, text)
  from public, anon, authenticated;
revoke all on function public.void_manual_payment(uuid) from public, anon, authenticated;
revoke all on function public.set_quoted_price(uuid, integer) from public, anon, authenticated;

grant execute on function public.record_manual_payment(uuid, uuid, public.payment_method, integer, text)
  to service_role;
grant execute on function public.void_manual_payment(uuid) to service_role;
grant execute on function public.set_quoted_price(uuid, integer) to service_role;
