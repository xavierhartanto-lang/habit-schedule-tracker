import "server-only";

import { collectCheckIns } from "@/features/home/adaptive/signals";
import { loadProactiveWithAnalysis, proactiveWindow } from "@/features/proactive/server/service";
import { syncGoogleCalendar } from "@/features/google/server/sync";
import { claimLogEntry, getNotificationSettings, loadSentState, releaseLogEntry } from "@/lib/db/notifications";
import { getProfile } from "@/lib/db/profiles";
import { loadSchedulingBase } from "@/lib/db/scheduling";
import { getAssistantSettings } from "@/lib/db/scheduling-preferences";
import { DAILY_CAP, planNotification, type OutgoingNotification } from "@/lib/notifications/plan";
import { isQuietTime } from "@/lib/proactive/surface";
import { dateKeyInZone, isValidTimeZone } from "@/lib/scheduling/zoned";
import { DEFAULT_PROFILE } from "@/features/settings/defaults";
import { sendToUser } from "./push";

/**
 * One user's part of the background check. Runs signed in as that user
 * (lib/supabase/acting), so every read and write is theirs under RLS.
 *
 *   cheap exits (all off, quiet hours, daily cap)
 *   -> Google sync, so a clash added in Google shows up without opening the app
 *   -> the same engine Home uses (recommendations, daily brief, check-ins)
 *   -> at most one notification, claimed in the log before it's sent
 *
 * It never changes the calendar or tasks. A clash notification only says
 * what Whitespace would do; the fix waits for approval on Home.
 */

export type UserRunResult =
  | { status: "sent"; kind: OutgoingNotification["kind"]; delivered: number }
  | { status: "idle"; reason: string };

export async function runNotificationsForUser(userId: string, now = new Date()): Promise<UserRunResult> {
  const [settings, assistant, profile] = await Promise.all([
    getNotificationSettings(userId),
    getAssistantSettings(userId),
    getProfile(userId),
  ]);
  if (!settings.morningEnabled && !settings.checkInsEnabled && !settings.conflictsEnabled) return { status: "idle", reason: "all off" };
  const timeZone = isValidTimeZone(profile?.timezone) ? profile.timezone : DEFAULT_PROFILE.timezone;
  if (isQuietTime(now, timeZone, assistant)) return { status: "idle", reason: "quiet hours" };
  const todayKey = dateKeyInZone(now, timeZone);
  const sent = await loadSentState(userId, todayKey, now);
  if (sent.sentToday >= DAILY_CAP) return { status: "idle", reason: "daily cap" };

  const synced = await syncGoogleCalendar(userId, { now }).catch((error) => {
    console.warn("[push] google sync failed", error);
    return null;
  });
  if (synced?.status === "error") console.warn("[push] google sync:", synced.error);

  const base = await loadSchedulingBase(userId, proactiveWindow(now));
  const { state } = await loadProactiveWithAnalysis(userId, { now, surface: "all", base });
  const checkIns = collectCheckIns({ now, todayKey, timeZone: base.timeZone, openTasks: base.openTasks });

  const next = planNotification({
    now,
    timeZone: base.timeZone,
    todayKey,
    settings,
    assistant,
    brief: state.today,
    checkIns,
    recommendations: state.recommendations,
    sentKeys: sent.keys,
    sentToday: sent.sentToday,
  });
  if (!next) return { status: "idle", reason: "nothing new" };

  const logId = await claimLogEntry(userId, {
    kind: next.kind,
    dedupeKey: next.dedupeKey,
    covers: next.covers,
    localDate: todayKey,
    title: next.title,
    body: next.body,
  });
  if (!logId) return { status: "idle", reason: "already sent" };

  const report = await sendToUser(userId, next, now).catch((error) => {
    console.error("[push] send failed", error);
    return { devices: 0, delivered: 0 };
  });
  if (report.delivered === 0) {
    await releaseLogEntry(userId, logId);
    return { status: "idle", reason: report.devices ? "delivery failed" : "no devices" };
  }
  return { status: "sent", kind: next.kind, delivered: report.delivered };
}
