-- Keep extensions out of the public API schema (Supabase security advisor
-- 0014). The booking_staff exclusion constraint keeps working: it refers to
-- the operator classes directly, not by schema-qualified name.
create schema if not exists extensions;
alter extension btree_gist set schema extensions;
