-- Admin price edits only touch what a client still owes. Bookings paid in
-- full, and quotes still waiting for a price, can't be edited here, and the
-- money already paid (the deposit) is never changed.

drop function public.set_booking_price(uuid, integer);

-- Sets the remaining balance on a booking with money still owed. The new
-- price is what's been paid plus p_balance_cents. Returns the booking.
create function public.set_booking_balance(p_booking uuid, p_balance_cents integer)
returns public.bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where id = p_booking for update;
  if not found
     or b.status not in ('confirmed', 'completed')
     or b.quote_required
     or b.balance_cents <= 0 then
    raise exception 'not_priceable' using errcode = 'P0001';
  end if;
  if p_balance_cents is null or p_balance_cents < 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  update public.bookings
     set total_cents = b.amount_paid_cents + p_balance_cents
   where id = p_booking
  returning * into b;
  return b;
end;
$$;

revoke all on function public.set_booking_balance(uuid, integer) from public, anon, authenticated;
grant execute on function public.set_booking_balance(uuid, integer) to service_role;
