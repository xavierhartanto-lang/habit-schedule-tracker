import "server-only";

import { clockLabel, shortDate } from "@/lib/assistant/dates";
import type { LookupRecord } from "@/lib/assistant/lookup";
import { listConversations } from "@/lib/db/conversations";
import { listContextItems } from "@/lib/db/context-items";
import { listEventsForRange } from "@/lib/db/events";
import { listGoals } from "@/lib/db/goals";
import { listActiveHabits } from "@/lib/db/habits";
import { getNotificationSettings, listSubscriptions } from "@/lib/db/notifications";
import { listTasks } from "@/lib/db/tasks";
import { listTemplates } from "@/lib/db/templates";
import { dueParts } from "@/lib/domain/tasks";
import { WEEKDAY_LABEL } from "@/lib/domain/templates";
import type { Commitment } from "@/lib/domain/types";
import { addDaysToKey, dateKeyInZone, timeKeyInZone } from "@/lib/scheduling/zoned";

/**
 * Loads everything the user has saved, as lookup records, so a question like
 * "have I set a reminder for Science Bowl?" is checked against all of it.
 * Every source loads on its own: one that fails (or whose migration hasn't
 * run) is left out and not reported as checked, never as "nothing there".
 */

const BYDAY: Record<string, string> = { MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" };

function safe<T>(label: string, p: Promise<T>): Promise<T | null> {
  return p.catch((error) => {
    console.warn(`[lookup] ${label} unavailable`, (error as Error)?.message ?? error);
    return null;
  });
}

function eventDetail(e: Commitment, timeZone: string): string {
  const tz = e.timezone ?? timeZone;
  const parts: string[] = [];
  const byday = e.recurrenceRule?.match(/BYDAY=([A-Z,]+)/)?.[1];
  if (e.startsAt) {
    const start = new Date(e.startsAt);
    const time = e.allDay ? "all day" : `${clockLabel(timeKeyInZone(start, tz))}${e.endsAt ? `-${clockLabel(timeKeyInZone(new Date(e.endsAt), tz))}` : ""}`;
    if (e.recurrenceRule) parts.push(`repeats ${byday ? byday.split(",").map((d) => BYDAY[d] ?? d).join("/") : "regularly"}, ${time}`);
    else parts.push(`${shortDate(dateKeyInZone(start, tz))}, ${time}`);
  } else {
    parts.push("not on the calendar yet");
  }
  if (e.location) parts.push(`at ${e.location}`);
  if (e.taskId) parts.push("work session for a task");
  if (e.externalSource === "google") parts.push("from Google Calendar");
  return parts.join("; ");
}

export async function loadLookupRecords(
  userId: string,
  options: { timeZone: string; personalization: boolean; memory: boolean; now?: Date },
): Promise<LookupRecord[]> {
  const now = options.now ?? new Date();
  const tz = options.timeZone;
  const todayKey = dateKeyInZone(now, tz);
  const from = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const to = new Date(now.getTime() + 180 * 86_400_000).toISOString();

  const [templates, tasks, events, habits, goals, facts, notif, devices, chats] = await Promise.all([
    safe("templates", listTemplates(userId)),
    safe("tasks", listTasks(userId, { doneWithinDays: 60 })),
    safe("events", listEventsForRange(userId, { from, to })),
    safe("habits", listActiveHabits(userId, { from: addDaysToKey(todayKey, -6), to: todayKey })),
    safe("goals", listGoals(userId, { limit: 100 })),
    options.personalization ? safe("facts", listContextItems(userId, { limit: 300 })) : Promise.resolve(null),
    safe("notifications", getNotificationSettings(userId)),
    safe("devices", listSubscriptions(userId)),
    options.memory ? safe("chats", listConversations(userId, { kind: "assistant", limit: 30 })) : Promise.resolve(null),
  ]);

  const out: LookupRecord[] = [];

  for (const t of templates ?? []) {
    const p = t.payload;
    const text = [p.subject, p.body, p.match, p.to].filter(Boolean).join(" \n");
    if (t.templateType === "email_template") {
      out.push({ kind: "email_template", title: t.title, detail: `saved email, filled in when asked in chat${p.match ? `; for events like "${p.match}"` : ""}; to ${p.to || "(no one yet)"}`, text });
      continue;
    }
    const when =
      t.schedule.kind === "weekly"
        ? `emails every ${WEEKDAY_LABEL[t.schedule.weekday]} at ${clockLabel(t.schedule.time)}`
        : `emails when an event${p.match ? ` matching "${p.match}"` : ""} is booked`;
    out.push({ kind: "automation", title: t.title, detail: `${when}; to ${p.to || "(no one yet)"}; ${t.active ? "ON" : "OFF (saved but turned off)"}`, text });
  }

  for (const t of tasks ?? []) {
    const due = dueParts(t.dueAt, tz);
    const status =
      t.status === "done"
        ? `done${t.completedAt ? ` ${shortDate(dateKeyInZone(new Date(t.completedAt), tz))}` : ""}`
        : `open, ${t.priority} priority`;
    const parts = [status, due ? `due ${shortDate(due.date)}${due.time ? ` ${clockLabel(due.time)}` : ""}` : null, t.repeat ? `repeats ${t.repeat}` : null];
    out.push({ kind: "task", title: t.title, detail: parts.filter(Boolean).join("; "), text: t.description });
  }

  if (events) {
    const seen = new Set<string>();
    // Repeating events once; one-offs nearest first.
    const sorted = [...events.events, ...events.unplaced].sort(
      (a, b) => Number(!!b.recurrenceRule) - Number(!!a.recurrenceRule) || Math.abs(Date.parse(a.startsAt ?? "") - now.getTime()) - Math.abs(Date.parse(b.startsAt ?? "") - now.getTime()),
    );
    for (const e of sorted) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      const past = e.startsAt && !e.recurrenceRule && Date.parse(e.endsAt ?? e.startsAt) < now.getTime();
      out.push({ kind: "event", title: e.title, detail: `${past ? "past: " : ""}${eventDetail(e, tz)}`, text: [e.notes, e.location].filter(Boolean).join(" \n") });
      if (out.length > 1500) break;
    }
  }

  for (const h of habits ?? []) {
    const c = h.cadence;
    const how = c.type === "daily" ? "daily" : c.type === "weekly" ? `${c.timesPerWeek}x a week` : c.days.map((d) => WEEKDAY_LABEL[d].slice(0, 3)).join("/");
    out.push({ kind: "habit", title: h.title, detail: `${how}; done ${h.completedOn.length} of the last 7 days${h.completedOn.includes(todayKey) ? ", including today" : ""}`, text: h.description });
  }

  for (const g of goals ?? []) {
    out.push({ kind: "goal", title: g.title, detail: [g.status, g.targetDate ? `by ${shortDate(g.targetDate)}` : null, g.progress ? `${g.progress}% there` : null].filter(Boolean).join("; "), text: [g.description, ...g.milestones.map((m) => m.title)].filter(Boolean).join(" \n") });
  }

  for (const f of facts ?? []) {
    out.push({ kind: "saved_fact", title: f.title, detail: f.category.replace("_", " "), text: f.details });
  }

  if (notif) {
    const phone = devices == null ? "" : devices.length ? "" : " (no phone connected yet, so nothing is delivered)";
    out.push(
      { kind: "notification", title: "Morning brief reminder", detail: `${notif.morningEnabled ? `ON at ${clockLabel(notif.morningTime)}` : "OFF"}${phone}`, text: "phone notification reminder morning" },
      { kind: "notification", title: "Evening check-in reminder", detail: `${notif.checkInsEnabled ? `ON at ${clockLabel(notif.checkInTime)}` : "OFF"}${phone}`, text: "phone notification reminder check in tasks due" },
      { kind: "notification", title: "Conflict alerts", detail: `${notif.conflictsEnabled ? "ON" : "OFF"}${phone}`, text: "phone notification reminder alert conflict overlap clash" },
    );
  }

  for (const c of chats ?? []) {
    if (!c.title && !c.summary) continue;
    out.push({ kind: "chat", title: c.title ?? "Untitled chat", detail: `${shortDate(dateKeyInZone(new Date(c.lastMessageAt), tz))}${c.summary ? `: ${c.summary.replace(/\s+/g, " ").slice(0, 200)}` : ""}`, text: c.summary });
  }

  return out;
}
