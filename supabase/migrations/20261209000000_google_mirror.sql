-- =============================================================
-- Whitespace plans in Google Calendar (one-way: Whitespace → Google).
--
-- google_connections.mirror_plans: the user turned on "Show my
--   Whitespace plans in Google Calendar". Copies go to their main
--   calendar, each marked privately so the import skips them and the
--   mirror only ever changes its own copies.
-- mirror_synced_at / mirror_error: last run, for throttling and Settings.
--
-- Additive only. Existing connections start with it off.
-- =============================================================

alter table public.google_connections
  add column if not exists mirror_plans boolean not null default false,
  add column if not exists mirror_synced_at timestamptz,
  add column if not exists mirror_error text check (mirror_error is null or char_length(mirror_error) <= 500);
