-- Stress Studios price list as of 2026. Run once against a fresh database
-- after the migrations.
--
-- Amounts are in cents. For hourly services price_cents is the hourly rate.
-- max_hours is null everywhere: no cap on session length (set one from /admin).

insert into public.services
  (name, description, pricing, scheduling, price_cents, min_hours, max_hours,
   duration_minutes, deposit_percent, fixed_deposit_cents, allow_pay_in_full,
   details, sort_order)
values
  ('Tracking Session', 'Recording time with an engineer.',
   'hourly', 'slot', 6000, 2, null, 60, 50, null, true,
   array[
     'Includes stems + project after your session',
     '$25 charge for running more than 30 minutes over (unless notice was given)',
     'Add rush mix and master at checkout: +$50, priority delivery in 3-5 days (no $25 overtime charge)'
   ], 1),

  ('Mixing', 'Send us your session and we''ll quote the mix.',
   'quote', 'request', 0, 1, null, 60, 100, 3000, true,
   array[
     'Final price depends on the number of songs and their length',
     'We''ll send your quote before any work starts'
   ], 2),

  ('Mastering', 'Flat-rate mastering.',
   'flat', 'request', 10000, 1, null, 60, 50, null, false,
   array[
     '50% deposit to start; the balance is due once your final master is done'
   ], 3),

  ('Music Video (DP)', 'Director of photography for your music video.',
   'flat', 'request', 30000, 1, null, 60, 50, null, true,
   array[
     'Any music video up to 5 minutes long',
     'Flat rate for our first 6 months open'
   ], 4),

  ('Reels', 'Short-form clips for Instagram and TikTok.',
   'quote', 'request', 0, 1, null, 60, 100, 4000, true,
   array[
     'Price varies with the number of clips needed',
     'We''ll send your quote before any work starts'
   ], 5),

  ('Podcast Hosting', 'Technician-supervised podcast sessions.',
   'hourly', 'slot', 4500, 2, null, 60, 50, null, true,
   array[
     'Includes mic setup, a technician, and options for how to broadcast your stream'
   ], 6),

  ('Photo Shoot', 'Studio photo session.',
   'hourly', 'slot', 4500, 2, null, 60, 50, null, true,
   array[
     'All raw photos included',
     'Up to 30 photos edited',
     '$10 per photo beyond the 30 photo limit',
     'Photo edits / graphic design: $20 per edit'
   ], 7);

insert into public.service_addons (service_id, name, description, price_cents, sort_order)
select id, 'Rush mix and master', 'Priority mix and master, delivered in 3-5 days.', 5000, 1
  from public.services where name = 'Tracking Session';

-- Assign the staff who must be free for each calendar-booked service from
-- /admin ("Who runs each session"), or in SQL:
--   insert into public.service_staff (service_id, staff_id)
--   select s.id, p.id from public.services s, public.profiles p
--    where s.name = 'Tracking Session' and p.email = 'engineer@example.com';
--
-- Promote the first admin (after they have signed up):
--   update public.profiles set role = 'admin' where email = 'owner@example.com';
