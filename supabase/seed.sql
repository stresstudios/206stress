-- Stress Studios price list as of 2026, plus example opening hours.
-- Run once against a fresh database after the migrations.
--
-- Amounts are in cents. For hourly services price_cents is the hourly rate.

insert into public.studio_hours (weekday, opens, closes) values
  (1, '10:00', '22:00'),
  (2, '10:00', '22:00'),
  (3, '10:00', '22:00'),
  (4, '10:00', '22:00'),
  (5, '10:00', '23:00'),
  (6, '12:00', '23:00')
on conflict (weekday) do nothing;

insert into public.services
  (name, description, pricing, scheduling, price_cents, min_hours, max_hours,
   duration_minutes, deposit_percent, fixed_deposit_cents, details, sort_order)
values
  ('Tracking Session', 'Recording time with an engineer.',
   'hourly', 'slot', 6000, 2, 8, 60, 50, null,
   array[
     'Includes stems + project after your session',
     '$25 charge for running more than 30 minutes over (unless notice was given)',
     'Rush mix and master: +$50 (no $25 overage charge, since your mix is finished on the spot)'
   ], 1),

  ('Mixing', 'Send us your session and we''ll quote the mix.',
   'quote', 'request', 0, 1, 1, 60, 100, 3000,
   array[
     'Final price depends on the number of songs and their length',
     'We''ll send your quote before any work starts'
   ], 2),

  ('Mastering', 'Flat-rate mastering.',
   'flat', 'request', 10000, 1, 1, 60, 100, null,
   array[]::text[], 3),

  ('Music Video (DP)', 'Director of photography for your music video.',
   'flat', 'request', 30000, 1, 1, 60, 50, null,
   array[
     'Any music video up to 5 minutes long',
     'Flat rate for our first 6 months open'
   ], 4),

  ('Reels', 'Short-form clips for Instagram and TikTok.',
   'quote', 'request', 0, 1, 1, 60, 100, 4000,
   array[
     'Price varies with the number of clips needed',
     'We''ll send your quote before any work starts'
   ], 5),

  ('Podcast Hosting', 'Technician-supervised podcast sessions.',
   'hourly', 'slot', 4500, 2, 8, 60, 50, null,
   array[
     'Includes mic setup, a technician, and options for how to broadcast your stream'
   ], 6),

  ('Photo Shoot', 'Studio photo session.',
   'hourly', 'slot', 4500, 2, 8, 60, 50, null,
   array[
     'All raw photos included',
     '30 full photos edited',
     '$10 per photo after the 10 photo limit',
     'Photo edits / graphic design: $20 per edit'
   ], 7);

-- Assign the staff who must be free for each calendar-booked service:
--   insert into public.service_staff (service_id, staff_id)
--   select s.id, p.id from public.services s, public.profiles p
--    where s.name = 'Tracking Session' and p.email = 'engineer@example.com';
--
-- Promote the first admin (after they have signed up):
--   update public.profiles set role = 'admin' where email = 'owner@example.com';
