-- Files delivered through Cloudflare R2. The objects live in a private
-- bucket; this table records what each booking has. Only the server reads or
-- writes it (service role), after checking who is asking, so RLS is on with
-- no policies for signed-in users.
--
--   preview: tagged mixes, watermarked or low-res photos and video. The
--            client can download these any time.
--   final:   the real deliverables. Locked until the booking is paid off
--            (or, for cash bookings, an admin releases them).
--   client:  stems and references the client uploads themselves.

create type public.file_kind as enum ('preview', 'final', 'client');

create table public.booking_files (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  kind public.file_kind not null,
  r2_key text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 255),
  content_type text not null default 'application/octet-stream',
  size_bytes bigint not null check (size_bytes > 0),
  -- The R2 multipart upload, while it is still in progress.
  upload_id text,
  -- removed: deleted from R2 (downloaded and cleared to make space, or
  -- past the 90-day lifecycle rule). The row stays so the client sees it.
  status text not null default 'uploading' check (status in ('uploading', 'ready', 'removed')),
  uploaded_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  -- First time the client downloaded it (previews and finals only).
  downloaded_at timestamptz,
  removed_at timestamptz
);

create index booking_files_booking_idx on public.booking_files (booking_id, kind);
create index booking_files_stale_idx on public.booking_files (created_at) where status = 'uploading';
create index booking_files_downloaded_idx on public.booking_files (downloaded_at)
  where status = 'ready' and downloaded_at is not null;

alter table public.booking_files enable row level security;
revoke all on public.booking_files from anon, authenticated;

alter table public.bookings
  add column files_released_at timestamptz,
  add column files_released_by uuid references public.profiles (id),
  add column files_notified_at timestamptz;

comment on column public.bookings.files_released_at is
  'Cash bookings only: when an admin released the final files.';
comment on column public.bookings.files_notified_at is
  'When the client was last told their final files are ready.';

-- Claims the "your files are ready" notice for a booking. True at most once
-- per batch of finals: again only if more finals were finished since.
create function public.claim_files_ready_notice(p_booking uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  latest timestamptz;
begin
  select max(completed_at) into latest
    from public.booking_files
   where booking_id = p_booking and kind = 'final' and status = 'ready';
  if latest is null then
    return false;
  end if;
  update public.bookings
     set files_notified_at = now()
   where id = p_booking
     and (files_notified_at is null or files_notified_at < latest);
  return found;
end;
$$;

revoke all on function public.claim_files_ready_notice(uuid) from public, anon, authenticated;
grant execute on function public.claim_files_ready_notice(uuid) to service_role;

-- Storage held in R2 by files that are uploading or ready.
create function public.delivery_storage_bytes()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(size_bytes), 0)::bigint
    from public.booking_files
   where status in ('uploading', 'ready');
$$;

-- Files the client has already downloaded, oldest download first, that can
-- be cleared to make room: downloaded at least p_min_age ago. Returns just
-- enough of them to free p_needed bytes (or all of them, if that's not
-- enough). The app deletes each from R2, then marks it removed.
create function public.files_to_clear(p_needed bigint, p_min_age interval)
returns setof public.booking_files
language sql
stable
security definer
set search_path = ''
as $$
  select f.*
    from (
      select bf.*, sum(bf.size_bytes) over (order by bf.downloaded_at, bf.id) as running
        from public.booking_files bf
       where bf.status = 'ready'
         and bf.kind in ('preview', 'final')
         and bf.downloaded_at is not null
         and bf.downloaded_at < now() - p_min_age
    ) x
    join public.booking_files f on f.id = x.id
   where x.running - x.size_bytes < p_needed
   order by x.downloaded_at, x.id;
$$;

-- Records a new upload, refusing it if the bucket would go over p_cap_bytes.
-- Uploads are reserved one at a time, so two at once can't both squeeze in.
create function public.reserve_booking_file(
  p_booking uuid,
  p_kind public.file_kind,
  p_key text,
  p_file_name text,
  p_content_type text,
  p_size bigint,
  p_upload_id text,
  p_uploaded_by uuid,
  p_cap_bytes bigint
)
returns public.booking_files
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.booking_files;
begin
  perform pg_advisory_xact_lock(hashtext('booking_files_storage'));
  if public.delivery_storage_bytes() + p_size > p_cap_bytes then
    raise exception 'storage_full' using errcode = 'P0001';
  end if;
  insert into public.booking_files (
    booking_id, kind, r2_key, file_name, content_type, size_bytes, upload_id, uploaded_by
  )
  values (p_booking, p_kind, p_key, p_file_name, p_content_type, p_size, p_upload_id, p_uploaded_by)
  returning * into f;
  return f;
end;
$$;

revoke all on function public.delivery_storage_bytes() from public, anon, authenticated;
revoke all on function public.files_to_clear(bigint, interval) from public, anon, authenticated;
revoke all on function public.reserve_booking_file(uuid, public.file_kind, text, text, text, bigint, text, uuid, bigint)
  from public, anon, authenticated;
grant execute on function public.delivery_storage_bytes() to service_role;
grant execute on function public.files_to_clear(bigint, interval) to service_role;
grant execute on function public.reserve_booking_file(uuid, public.file_kind, text, text, text, bigint, text, uuid, bigint)
  to service_role;
