import "server-only";

import { DEFAULT_NOTIFICATION_SETTINGS, isValidTime, type NotificationSettings } from "@/lib/notifications/plan";
import { DataValidationError, dbError, requireDb } from "./client";
import type { NotificationKindEnum, NotificationSettingsRow, PushSubscriptionRow } from "./database.types";

/**
 * Phone notifications: devices, settings and the sent log. Every query runs
 * as the signed-in user (or the user the background check signed in as),
 * so RLS limits it to their own rows.
 */

/** Postgres "relation does not exist": the migration hasn't run yet. */
export function isMissingNotificationTables(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "42P01" || code === "PGRST205" || code === "42883" || code === "PGRST202";
}

function fromRow(row: NotificationSettingsRow): NotificationSettings {
  return {
    morningEnabled: row.morning_enabled,
    morningTime: isValidTime(row.morning_time) ? row.morning_time : DEFAULT_NOTIFICATION_SETTINGS.morningTime,
    checkInsEnabled: row.check_ins_enabled,
    checkInTime: isValidTime(row.check_in_time) ? row.check_in_time : DEFAULT_NOTIFICATION_SETTINGS.checkInTime,
    conflictsEnabled: row.conflicts_enabled,
  };
}

export async function getNotificationSettings(userId: string): Promise<NotificationSettings> {
  const supabase = await requireDb();
  const { data, error } = await supabase.from("notification_settings").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw dbError(error);
  return data ? fromRow(data) : DEFAULT_NOTIFICATION_SETTINGS;
}

export function parseNotificationSettings(input: unknown): NotificationSettings {
  const v = (input ?? {}) as Record<string, unknown>;
  const bool = (x: unknown) => x === true;
  if (!isValidTime(v.morningTime) || !isValidTime(v.checkInTime)) {
    throw new DataValidationError("Pick a valid time.");
  }
  return {
    morningEnabled: bool(v.morningEnabled),
    morningTime: v.morningTime,
    checkInsEnabled: bool(v.checkInsEnabled),
    checkInTime: v.checkInTime,
    conflictsEnabled: bool(v.conflictsEnabled),
  };
}

export async function saveNotificationSettings(userId: string, input: unknown): Promise<NotificationSettings> {
  const s = parseNotificationSettings(input);
  const supabase = await requireDb();
  const { error } = await supabase.from("notification_settings").upsert(
    {
      user_id: userId,
      morning_enabled: s.morningEnabled,
      morning_time: s.morningTime,
      check_ins_enabled: s.checkInsEnabled,
      check_in_time: s.checkInTime,
      conflicts_enabled: s.conflictsEnabled,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  if (error) throw dbError(error);
  return s;
}

// ---------------------------------------------------------------------------
// Devices
// ---------------------------------------------------------------------------

export type DeviceSubscription = { endpoint: string; p256dh: string; auth: string };

const MAX_ENDPOINT = 1000;
const KEY = /^[A-Za-z0-9_-]{8,200}={0,2}$/;

export function parseSubscription(input: unknown): DeviceSubscription {
  const v = (input ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = typeof v.endpoint === "string" ? v.endpoint : "";
  let url: URL | null = null;
  try {
    url = new URL(endpoint);
  } catch {
    url = null;
  }
  const p256dh = v.keys?.p256dh;
  const auth = v.keys?.auth;
  if (!url || url.protocol !== "https:" || endpoint.length > MAX_ENDPOINT || typeof p256dh !== "string" || typeof auth !== "string" || !KEY.test(p256dh) || !KEY.test(auth)) {
    throw new DataValidationError("This device's notification details look wrong. Try again.");
  }
  return { endpoint, p256dh, auth };
}

/** Saves this device for the signed-in user (takes it over if another account had it). */
export async function saveSubscription(sub: DeviceSubscription, userAgent: string | null): Promise<void> {
  const supabase = await requireDb();
  const { error } = await supabase.rpc("claim_push_subscription", {
    p_endpoint: sub.endpoint,
    p_p256dh: sub.p256dh,
    p_auth: sub.auth,
    p_user_agent: userAgent ? userAgent.slice(0, 300) : null,
  });
  if (error) throw dbError(error);
}

export async function deleteSubscription(userId: string, endpoint: string): Promise<void> {
  const supabase = await requireDb();
  const { error } = await supabase.from("push_subscriptions").delete().eq("user_id", userId).eq("endpoint", endpoint);
  if (error) throw dbError(error);
}

export async function listSubscriptions(userId: string): Promise<PushSubscriptionRow[]> {
  const supabase = await requireDb();
  const { data, error } = await supabase.from("push_subscriptions").select("*").eq("user_id", userId).limit(20);
  if (error) throw dbError(error);
  return data ?? [];
}

export async function recordDeliveries(userId: string, results: { id: string; ok: boolean; failures: number }[], now: Date): Promise<void> {
  const supabase = await requireDb();
  await Promise.all(
    results.map(({ id, ok, failures }) =>
      supabase
        .from("push_subscriptions")
        .update(ok ? { failures: 0, last_success_at: now.toISOString() } : { failures: failures + 1 })
        .eq("user_id", userId)
        .eq("id", id),
    ),
  );
}

export async function deleteSubscriptionsById(userId: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const supabase = await requireDb();
  const { error } = await supabase.from("push_subscriptions").delete().eq("user_id", userId).in("id", ids);
  if (error) throw dbError(error);
}

// ---------------------------------------------------------------------------
// Sent log
// ---------------------------------------------------------------------------

/** Keys sent in the last 30 days, and how many went out on `todayKey` (tests excluded). */
export async function loadSentState(userId: string, todayKey: string, now: Date): Promise<{ keys: Set<string>; sentToday: number }> {
  const supabase = await requireDb();
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const { data, error } = await supabase
    .from("notification_log")
    .select("kind, dedupe_key, covers, local_date")
    .eq("user_id", userId)
    .gte("sent_at", since)
    .limit(1000);
  if (error) throw dbError(error);
  const keys = new Set<string>();
  let sentToday = 0;
  for (const r of data ?? []) {
    keys.add(r.dedupe_key);
    for (const k of r.covers ?? []) keys.add(k);
    if (r.local_date === todayKey && r.kind !== "test") sentToday += 1;
  }
  return { keys, sentToday };
}

/**
 * Claims a notification before sending. False when another run already
 * claimed the same key (unique index), so two overlapping runs can't double-send.
 */
export async function claimLogEntry(
  userId: string,
  entry: { kind: NotificationKindEnum; dedupeKey: string; covers: string[]; localDate: string; title: string; body: string },
): Promise<string | null> {
  const supabase = await requireDb();
  const { data, error } = await supabase
    .from("notification_log")
    .insert({
      user_id: userId,
      kind: entry.kind,
      dedupe_key: entry.dedupeKey,
      covers: entry.covers,
      local_date: entry.localDate,
      title: entry.title,
      body: entry.body,
    })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505") return null;
    throw dbError(error);
  }
  return data.id;
}

/** Nothing reached a device: release the claim so the next run can try again. */
export async function releaseLogEntry(userId: string, id: string): Promise<void> {
  const supabase = await requireDb();
  await supabase.from("notification_log").delete().eq("user_id", userId).eq("id", id);
}
