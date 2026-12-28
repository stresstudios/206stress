-- Google Calendar links for everyone, several per person. Replaces the
-- staff-only, one-per-person staff_calendar_connections table.
--
-- can_check:       Google granted free/busy access (asked of staff only).
-- check_conflicts: busy times on this calendar block bookings (staff only).
-- add_sessions:    confirmed sessions are added to this calendar (staff get
--                  the sessions they run; customers get the ones they booked).
--
-- OAuth tokens are encrypted by the app (AES-256-GCM) before storage. No RLS
-- policies and no grants to anon/authenticated: only the service role reads
-- this table.
create table public.calendar_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  google_email text not null,
  calendar_ids text[] not null default '{primary}',
  can_check boolean not null default false,
  check_conflicts boolean not null default false,
  constraint calendar_connections_check_needs_grant check (not check_conflicts or can_check),
  add_sessions boolean not null default true,
  refresh_token_enc text not null,
  access_token_enc text,
  access_token_expires_at timestamptz,
  is_active boolean not null default true,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, google_email)
);

insert into public.calendar_connections (
  user_id, google_email, calendar_ids, can_check, check_conflicts, add_sessions,
  refresh_token_enc, access_token_enc, access_token_expires_at,
  is_active, last_error, created_at, updated_at
)
select staff_id, google_email, calendar_ids, true, true, true,
       refresh_token_enc, access_token_enc, access_token_expires_at,
       is_active, last_error, created_at, updated_at
  from public.staff_calendar_connections;

drop table public.staff_calendar_connections;

create trigger calendar_connections_touch before update on public.calendar_connections
  for each row execute function private.touch_updated_at();

alter table public.calendar_connections enable row level security;
revoke all on public.calendar_connections from anon, authenticated;
grant all on public.calendar_connections to service_role;
