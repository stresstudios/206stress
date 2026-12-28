-- Cover the foreign keys the Supabase performance advisor flagged, so joins
-- and cascading deletes don't scan whole tables as bookings grow.
create index if not exists booking_addons_addon_idx on public.booking_addons (addon_id);
create index if not exists bookings_service_idx on public.bookings (service_id);
create index if not exists payments_recorded_by_idx on public.payments (recorded_by);
create index if not exists service_staff_staff_idx on public.service_staff (staff_id);
