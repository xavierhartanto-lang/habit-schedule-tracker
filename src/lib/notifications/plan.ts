import type { AssistantSettings, DailyBrief, Recommendation } from "@/features/proactive/types";
import type { CheckInItem } from "@/features/home/adaptive/types";
import { LEVEL_RULES, isQuietTime } from "@/lib/proactive/surface";
import { quote } from "@/lib/proactive/text";
import { addDaysToKey, daysBetweenKeys, formatDateKey, minutesInZone } from "@/lib/scheduling/zoned";

/**
 * Phone notifications: what to send right now, if anything. Pure and
 * deterministic, so the background check and the tests agree.
 *
 * Calm by design:
 *  - never in quiet hours
 *  - at most DAILY_CAP a day
 *  - the same thing is never sent twice (dedupe keys in notification_log)
 *  - morning and check-in only inside a window after their time, so a late
 *    run never sends "good morning" at 3 PM
 *  - at most one notification per run; a clash outranks the rest
 */

export type NotificationSettings = {
  morningEnabled: boolean;
  /** "HH:MM" local. */
  morningTime: string;
  checkInsEnabled: boolean;
  checkInTime: string;
  conflictsEnabled: boolean;
};

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  morningEnabled: true,
  morningTime: "07:30",
  checkInsEnabled: true,
  checkInTime: "20:00",
  conflictsEnabled: true,
};

export type NotificationKind = "morning" | "check_in" | "conflict";

export type OutgoingNotification = {
  kind: NotificationKind;
  /** Logged; never sent twice. */
  dedupeKey: string;
  /** Extra keys this one notification also covers (several check-ins in one). */
  covers: string[];
  title: string;
  body: string;
  /** Where a tap opens. */
  url: string;
  /** Same tag replaces an older notification on the device instead of stacking. */
  tag: string;
};

export const DAILY_CAP = 3;
/** Morning and check-in still go out this long after their time (a late or missed run). */
export const SEND_WINDOW_MINUTES = 180;
/** Clashes further out than this wait: Home shows them, the phone stays quiet. */
export const CONFLICT_HORIZON_DAYS = 7;
/** A check-in is only news for tasks due today or yesterday. Older ones wait on Home. */
const CHECK_IN_DAYS_BACK = 1;

const CONFLICT_KINDS: ReadonlySet<Recommendation["kind"]> = new Set(["commitment_conflict", "plan_broken"]);
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;

export type PlanInput = {
  now: Date;
  timeZone: string;
  /** Local YYYY-MM-DD. */
  todayKey: string;
  settings: NotificationSettings;
  assistant: AssistantSettings;
  /** Null when the engine couldn't run. Morning is skipped then. */
  brief: DailyBrief | null;
  /** Home's "Did you do it?" items, newest first. */
  checkIns: CheckInItem[];
  /** Open recommendations (engine "all" surface). */
  recommendations: Recommendation[];
  /** Every dedupe key (and covered key) already sent. */
  sentKeys: ReadonlySet<string>;
  /** Notifications already sent today (local), tests excluded. */
  sentToday: number;
};

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function toMinutes(hhmm: string): number | null {
  const m = TIME.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Now is at or after `time` today, and less than SEND_WINDOW_MINUTES past it (no wrap past midnight). */
export function inSendWindow(now: Date, timeZone: string, time: string): boolean {
  const at = toMinutes(time);
  if (at === null) return false;
  const m = minutesInZone(now, timeZone);
  return m >= at && m < at + SEND_WINDOW_MINUTES;
}

export function isValidTime(value: unknown): value is string {
  return typeof value === "string" && TIME.test(value);
}

export function morningKey(todayKey: string): string {
  return `morning:${todayKey}`;
}

export function checkInKey(item: Pick<CheckInItem, "taskId" | "dateKey">): string {
  return `check_in:${item.taskId}:${item.dateKey}`;
}

export function conflictKey(rec: Pick<Recommendation, "dedupeKey">): string {
  return `conflict:${rec.dedupeKey}`;
}

function conflict(input: PlanInput): OutgoingNotification | null {
  if (!input.settings.conflictsEnabled) return null;
  // Respect the assistant's level: "Minimal" only buzzes for high priority. Low never buzzes.
  const levelMin = PRIORITY_RANK[LEVEL_RULES[input.assistant.proactivity].minPriority];
  const maxRank = Math.min(levelMin, PRIORITY_RANK.medium);
  const fresh = input.recommendations.filter((r) => {
    if (r.status !== "open" || !CONFLICT_KINDS.has(r.kind)) return false;
    if (PRIORITY_RANK[r.priority] > maxRank) return false;
    if (input.sentKeys.has(conflictKey(r))) return false;
    if (r.target.date) {
      const ahead = daysBetweenKeys(input.todayKey, r.target.date);
      if (ahead < 0 || ahead > CONFLICT_HORIZON_DAYS) return false;
    }
    return true;
  });
  if (!fresh.length) return null;
  const sorted = fresh.slice().sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || (a.target.date ?? "").localeCompare(b.target.date ?? ""));
  const [first, ...rest] = sorted;
  const more = rest.length ? ` (+${rest.length} more on Home)` : "";
  return {
    kind: "conflict",
    dedupeKey: conflictKey(first),
    covers: rest.map(conflictKey),
    title: first.title,
    // The engine's message already proposes the fix and asks: "I'd skip Soccer that day. Want me to?"
    body: `${first.message}${more}`,
    url: "/",
    tag: "whitespace-conflict",
  };
}

function morning(input: PlanInput): OutgoingNotification | null {
  const { settings, brief, todayKey } = input;
  if (!settings.morningEnabled || !brief) return null;
  if (input.sentKeys.has(morningKey(todayKey))) return null;
  if (!inSendWindow(input.now, input.timeZone, settings.morningTime)) return null;
  // An empty day isn't worth a buzz.
  if (!brief.events.length && !brief.focus.length) return null;
  return {
    kind: "morning",
    dedupeKey: morningKey(todayKey),
    covers: [],
    title: formatDateKey(todayKey, { weekday: "long", month: "short", day: "numeric" }, "en-US"),
    body: brief.message,
    url: "/",
    tag: "whitespace-morning",
  };
}

function checkIn(input: PlanInput): OutgoingNotification | null {
  const { settings, todayKey } = input;
  if (!settings.checkInsEnabled) return null;
  if (!inSendWindow(input.now, input.timeZone, settings.checkInTime)) return null;
  const oldest = addDaysToKey(todayKey, -CHECK_IN_DAYS_BACK);
  // Each task is asked about once. "Did you do it?" Never overdue, late or behind.
  const items = input.checkIns.filter((i) => i.dateKey >= oldest && i.dateKey <= todayKey && !input.sentKeys.has(checkInKey(i)));
  if (!items.length) return null;
  const [first, ...rest] = items;
  const body = rest.length
    ? `Did you get to ${quote(first.title)} and ${rest.length === 1 ? "1 more" : `${rest.length} more`}?`
    : `Did you get to ${quote(first.title)}?`;
  return {
    kind: "check_in",
    dedupeKey: checkInKey(first),
    covers: rest.map(checkInKey),
    title: "Quick check",
    body,
    url: "/",
    tag: "whitespace-check-in",
  };
}

/** At most one notification for this run, or null. */
export function planNotification(input: PlanInput): OutgoingNotification | null {
  if (input.sentToday >= DAILY_CAP) return null;
  if (isQuietTime(input.now, input.timeZone, input.assistant)) return null;
  return conflict(input) ?? morning(input) ?? checkIn(input);
}

/** Notification text never grows past what a lock screen shows. */
export function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}
