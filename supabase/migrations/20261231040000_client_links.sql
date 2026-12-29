-- Links a client sends instead of uploading (Google Drive, Dropbox,
-- WeTransfer...), for files too big to upload or already shared. Only the
-- server reads or writes them, after checking who is asking.
create table public.booking_links (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  url text not null check (url ~* '^https?://' and char_length(url) <= 2000),
  label text check (char_length(label) <= 200),
  added_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);

create index booking_links_booking_idx on public.booking_links (booking_id);
alter table public.booking_links enable row level security;
revoke all on public.booking_links from anon, authenticated;

-- Services where the client must send their material (an upload or a
-- link) before the team can start, e.g. mixing and mastering.
alter table public.services add column needs_client_files boolean not null default false;
update public.services set needs_client_files = true where name ~* '(mix|master)';
