-- Phone notifications (Web Push).
--
--   push_subscriptions     one row per device that turned notifications on
--   notification_settings  which notifications the user wants, and when
--   notification_log       what was sent, so nothing is sent twice
--
-- The background check (/api/push/tick) reads push_subscriptions with the
-- server-only secret key to find who has a device, then does everything else
-- as that user, so RLS still applies to every read and write below.
--
-- Additive. Safe to run more than once.

-- ---------------------------------------------------------------------------
-- Devices
-- ---------------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  failures integer not null default 0,
  last_success_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists "push_subscriptions: read own" on public.push_subscriptions;
drop policy if exists "push_subscriptions: insert own" on public.push_subscriptions;
drop policy if exists "push_subscriptions: update own" on public.push_subscriptions;
drop policy if exists "push_subscriptions: delete own" on public.push_subscriptions;

create policy "push_subscriptions: read own" on public.push_subscriptions for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "push_subscriptions: insert own" on public.push_subscriptions for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "push_subscriptions: update own" on public.push_subscriptions for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "push_subscriptions: delete own" on public.push_subscriptions for delete to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- A browser can hand the same endpoint to a different account after a
-- sign-out and sign-in. RLS hides the old owner's row, so the upsert can't
-- take it over. This function moves the endpoint to the caller.
create or replace function public.claim_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
    set user_id = auth.uid(),
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = excluded.user_agent,
        failures = 0,
        updated_at = now();
end;
$$;

revoke all on function public.claim_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.claim_push_subscription(text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
create table if not exists public.notification_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  morning_enabled boolean not null default true,
  morning_time text not null default '07:30' check (morning_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  check_ins_enabled boolean not null default true,
  check_in_time text not null default '20:00' check (check_in_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  conflicts_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.notification_settings enable row level security;

drop policy if exists "notification_settings: read own" on public.notification_settings;
drop policy if exists "notification_settings: insert own" on public.notification_settings;
drop policy if exists "notification_settings: update own" on public.notification_settings;

create policy "notification_settings: read own" on public.notification_settings for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "notification_settings: insert own" on public.notification_settings for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "notification_settings: update own" on public.notification_settings for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

grant select, insert, update on public.notification_settings to authenticated;

-- ---------------------------------------------------------------------------
-- Sent log
-- ---------------------------------------------------------------------------
create table if not exists public.notification_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('morning', 'check_in', 'conflict', 'test')),
  -- "morning:2026-12-02", "check_in:<task id>:2026-12-01", "conflict:<dedupe key>"
  dedupe_key text not null,
  -- Other keys the same notification answered (several check-ins in one).
  covers text[] not null default '{}',
  -- The user's local date when it was sent: the daily cap counts these.
  local_date date not null,
  title text not null,
  body text not null,
  sent_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);

create index if not exists notification_log_user_date_idx on public.notification_log (user_id, local_date);

alter table public.notification_log enable row level security;

drop policy if exists "notification_log: read own" on public.notification_log;
drop policy if exists "notification_log: insert own" on public.notification_log;
drop policy if exists "notification_log: delete own" on public.notification_log;

create policy "notification_log: read own" on public.notification_log for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "notification_log: insert own" on public.notification_log for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "notification_log: delete own" on public.notification_log for delete to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, delete on public.notification_log to authenticated;
