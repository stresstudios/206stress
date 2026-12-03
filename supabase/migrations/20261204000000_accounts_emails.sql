-- Phone sign-up, customer emails, and quote bookkeeping.
--
--   * Customers can sign up with a phone number (SMS code) as well as an
--     email address. Their number is copied onto the profile, and the
--     profile's email becomes a contact address they can edit.
--   * Emails to customers (confirmations, receipts, quotes, payment requests,
--     reminders) are claimed in `notification_log` before sending, so a
--     retried webhook or cron run never sends the same email twice.
--   * Bookings remember when a quote was set and when the balance was last
--     requested from the client.

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, phone, full_name)
  values (
    new.id,
    nullif(new.email, ''),
    -- Supabase stores phone numbers without the leading "+".
    case when coalesce(new.phone, '') = '' then null else '+' || ltrim(new.phone, '+') end,
    nullif(new.raw_user_meta_data ->> 'full_name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

alter table public.bookings
  add column quoted_at timestamptz,
  add column balance_requested_at timestamptz;

create table public.notification_log (
  booking_id uuid not null references public.bookings (id) on delete cascade,
  -- confirmed, receipt, quote, balance_request, reminder
  kind text not null,
  -- Distinguishes repeatable emails (a payment id, a request time); empty
  -- for once-per-booking emails such as the confirmation.
  dedupe_key text not null default '',
  recipient text,
  sent_at timestamptz not null default now(),
  primary key (booking_id, kind, dedupe_key)
);

-- Server only, like webhook_events.
alter table public.notification_log enable row level security;
revoke all on public.notification_log from anon, authenticated;
grant all on public.notification_log to service_role;

create or replace function public.set_quoted_price(p_booking uuid, p_total_cents integer)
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
     set total_cents = p_total_cents, quote_required = false, quoted_at = now()
   where id = p_booking
  returning * into b;
  return b;
end;
$$;
