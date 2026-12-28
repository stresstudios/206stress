-- Services only the team can see and book, e.g. a $1 session for testing
-- the whole booking flow with a real card.
alter table public.services
  add column team_only boolean not null default false;

comment on column public.services.team_only is
  'Hidden from customers; only employees and admins see and book it.';

drop policy services_select on public.services;
create policy services_select on public.services for select to anon, authenticated
  using ((is_active and not team_only) or (select private.has_role('employee', 'admin')));

-- $1, paid in full (deposit_percent 100), 30 minutes on the calendar.
insert into public.services
  (name, description, pricing, scheduling, duration_minutes, price_cents,
   deposit_percent, allow_pay_in_full, min_hours, details, sort_order, team_only)
select
  'Test Session',
  'Team only. A real $1 booking for testing payments, emails, calendars and alerts.',
  'flat', 'slot', 30, 100, 100, true, 1,
  array['Only visible to the team', 'Charged $1 by card; refund it in Square afterwards'],
  999, true
where not exists (select 1 from public.services where name = 'Test Session');
