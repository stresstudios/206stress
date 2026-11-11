-- Example catalogue and opening hours. Edit to match the studio, then run
-- once against a fresh database.

insert into public.studio_hours (weekday, opens, closes) values
  (1, '10:00', '22:00'),
  (2, '10:00', '22:00'),
  (3, '10:00', '22:00'),
  (4, '10:00', '22:00'),
  (5, '10:00', '23:00'),
  (6, '12:00', '23:00')
on conflict (weekday) do nothing;

insert into public.services (name, description, duration_minutes, price_cents, deposit_percent, buffer_minutes, sort_order) values
  ('Recording session (2 hr)', 'Tracking with an engineer.', 120, 15000, 50, 15, 1),
  ('Recording session (4 hr)', 'Half-day block with an engineer.', 240, 28000, 50, 15, 2),
  ('Mixing consult', 'One hour with the mix engineer.', 60, 9000, 50, 0, 3);

-- Assign the staff who must be free for each service, for example:
--   insert into public.service_staff (service_id, staff_id)
--   select s.id, p.id from public.services s, public.profiles p
--    where s.name like 'Recording session%' and p.email = 'engineer@example.com';
--
-- Promote the first admin (after they have signed up):
--   update public.profiles set role = 'admin' where email = 'owner@example.com';
