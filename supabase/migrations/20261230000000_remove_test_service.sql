-- Testing is done: remove the $1 Test Session, its bookings (all expired or
-- cancelled and refunded in Square, which keeps its own payment history),
-- and the team-only flag it needed.
delete from public.bookings
where service_id = 'facff031-d3df-4a6d-a3cf-7b6ca3a2b3d3';

delete from public.services where id = 'facff031-d3df-4a6d-a3cf-7b6ca3a2b3d3';

drop policy services_select on public.services;
create policy services_select on public.services for select to anon, authenticated
  using (is_active or (select private.has_role('employee', 'admin')));

alter table public.services drop column team_only;
