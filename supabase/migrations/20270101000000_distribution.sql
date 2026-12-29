-- Music distribution (through Symphonic Distribution).
--
-- Customers an admin gives "distro access" can prepare releases: release
-- info, tracks, splits, cover art and lossless audio. Admins review them,
-- request changes or approve, then deliver them to Symphonic by hand using
-- the export. Everything here is reached only through the server (service
-- role), which checks who is asking; the tables are closed to browsers.

alter table public.profiles
  add column distro_access boolean not null default false;

comment on column public.profiles.distro_access is
  'May use the distribution pages. Separate from role; only admins change it.';

create table public.distro_releases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete restrict,
  status text not null default 'draft'
    check (status in ('draft', 'submitted', 'changes_requested', 'approved', 'delivered', 'live')),
  title text not null default '' check (char_length(title) <= 200),
  version text not null default '' check (char_length(version) <= 100),
  artists text[] not null default '{}',
  label text not null default '' check (char_length(label) <= 200),
  release_type text not null default 'single' check (release_type in ('single', 'ep', 'album')),
  genre text not null default '' check (char_length(genre) <= 80),
  language text not null default '' check (char_length(language) <= 80),
  release_date date,
  c_line text not null default '' check (char_length(c_line) <= 200),
  p_line text not null default '' check (char_length(p_line) <= 200),
  upc text not null default '' check (upc ~ '^[0-9]{0,14}$'),
  -- [{ "name": "...", "email": "...", "role": "...", "share": 50 }], shares add up to 100.
  splits jsonb not null default '[]'::jsonb check (jsonb_typeof(splits) = 'array'),
  -- The latest "changes requested" message shown to the artist.
  changes_note text not null default '',
  submitted_at timestamptz,
  approved_at timestamptz,
  delivered_at timestamptz,
  live_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index distro_releases_owner_idx on public.distro_releases (owner_id, created_at desc);
create index distro_releases_status_idx on public.distro_releases (status, updated_at desc);

create table public.distro_tracks (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references public.distro_releases (id) on delete cascade,
  position integer not null check (position > 0),
  title text not null default '' check (char_length(title) <= 200),
  version text not null default '' check (char_length(version) <= 100),
  artists text[] not null default '{}',
  writers text[] not null default '{}',
  producers text[] not null default '{}',
  isrc text not null default '' check (isrc ~ '^([A-Z]{2}[A-Z0-9]{3}[0-9]{7})?$'),
  explicit boolean not null default false,
  lyrics text not null default '' check (char_length(lyrics) <= 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index distro_tracks_release_idx on public.distro_tracks (release_id, position);

create table public.distro_files (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references public.distro_releases (id) on delete cascade,
  -- Audio belongs to a track; artwork to the release (track_id null).
  track_id uuid references public.distro_tracks (id) on delete cascade,
  kind text not null check (kind in ('audio', 'artwork')),
  r2_key text not null unique check (r2_key like 'distro/%'),
  file_name text not null check (char_length(file_name) between 1 and 255),
  content_type text not null default 'application/octet-stream',
  size_bytes bigint not null check (size_bytes > 0),
  upload_id text,
  -- removed: replaced by a newer upload, or failed the file check.
  status text not null default 'uploading' check (status in ('uploading', 'ready', 'removed')),
  -- What the file check read from the file (sample rate, bit depth, size...).
  meta jsonb not null default '{}'::jsonb,
  uploaded_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  removed_at timestamptz,
  check ((kind = 'audio') = (track_id is not null))
);

create index distro_files_release_idx on public.distro_files (release_id, kind, status);
create index distro_files_track_idx on public.distro_files (track_id) where track_id is not null;
create index distro_files_uploader_idx on public.distro_files (uploaded_by);

create table public.distro_notes (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references public.distro_releases (id) on delete cascade,
  author_id uuid not null references public.profiles (id),
  body text not null check (char_length(body) between 1 and 5000),
  created_at timestamptz not null default now()
);

create index distro_notes_release_idx on public.distro_notes (release_id, created_at);
create index distro_notes_author_idx on public.distro_notes (author_id);

create table public.distro_events (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references public.distro_releases (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  kind text not null,
  detail text not null default '',
  created_at timestamptz not null default now()
);

create index distro_events_release_idx on public.distro_events (release_id, created_at);
create index distro_events_actor_idx on public.distro_events (actor_id);

create trigger distro_releases_touch before update on public.distro_releases
  for each row execute function private.touch_updated_at();
create trigger distro_tracks_touch before update on public.distro_tracks
  for each row execute function private.touch_updated_at();

alter table public.distro_releases enable row level security;
alter table public.distro_tracks enable row level security;
alter table public.distro_files enable row level security;
alter table public.distro_notes enable row level security;
alter table public.distro_events enable row level security;
revoke all on public.distro_releases, public.distro_tracks, public.distro_files,
  public.distro_notes, public.distro_events from anon, authenticated;

-- Distro files are kept (no automatic deletion), but they share R2's free
-- 10 GB with deliveries, so the storage total counts both.
create or replace function public.delivery_storage_bytes()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select (
    coalesce((select sum(size_bytes) from public.booking_files where status in ('uploading', 'ready')), 0)
    + coalesce((select sum(size_bytes) from public.distro_files where status in ('uploading', 'ready')), 0)
  )::bigint;
$$;

create function public.reserve_distro_file(
  p_release uuid,
  p_track uuid,
  p_kind text,
  p_key text,
  p_file_name text,
  p_content_type text,
  p_size bigint,
  p_upload_id text,
  p_uploaded_by uuid,
  p_cap_bytes bigint
)
returns public.distro_files
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.distro_files;
begin
  -- Same lock as booking uploads, so the two can't overrun the cap together.
  perform pg_advisory_xact_lock(hashtext('booking_files_storage'));
  if public.delivery_storage_bytes() + p_size > p_cap_bytes then
    raise exception 'storage_full' using errcode = 'P0001';
  end if;
  insert into public.distro_files (
    release_id, track_id, kind, r2_key, file_name, content_type, size_bytes, upload_id, uploaded_by
  )
  values (p_release, p_track, p_kind, p_key, p_file_name, p_content_type, p_size, p_upload_id, p_uploaded_by)
  returning * into f;
  return f;
end;
$$;

revoke all on function public.reserve_distro_file(uuid, uuid, text, text, text, text, bigint, text, uuid, bigint)
  from public, anon, authenticated;
grant execute on function public.reserve_distro_file(uuid, uuid, text, text, text, text, bigint, text, uuid, bigint)
  to service_role;
