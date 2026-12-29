-- Customers can opt out of the studio using their work, name or images to
-- promote Stress Studios. Off by default (the terms grant permission unless
-- this is set). Only the server writes it, so no column grant to users.
alter table public.profiles
  add column if not exists promo_opt_out boolean not null default false;
