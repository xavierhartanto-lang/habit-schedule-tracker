import { areaColors, areaOf } from "@/lib/domain/life-areas";
import { cadenceLabel, isScheduledOn, weeklyTarget } from "@/lib/domain/habits";
import type { AreaColor, Commitment, Goal, Habit, LifeAreaRecord, Task, TaskPriority } from "@/lib/domain/types";
import { isSession } from "@/lib/proactive/analyze";
import { shortDate } from "@/lib/assistant/dates";
import { duration } from "@/lib/proactive/text";
import { expandEvents } from "@/lib/scheduling/recurrence";
import { addDaysToKey, dateKeyInZone, startOfDayInZone } from "@/lib/scheduling/zoned";
import { areaTimeBetween, UNASSIGNED } from "./area-time";

/**
 * What got done in a week: the Insights celebration page and the
 * assistant's "how did my week go?" both read this, so they always agree.
 * Pure and deterministic.
 *
 * Only real, recorded things count as wins: tasks checked off (each check-off
 * of a repeating task counts), habit check-ins, and Whitespace sessions the
 * user marked done or partly done. Calendar time counts only once it has
 * passed, and is called time on the calendar, never "attended".
 *
 * No shame by construction: nothing here is a miss count, a streak or a
 * comparison that can go down. A quiet week gets a calm line, not a warning.
 */

export type WinsInput = {
  /** ISO instant. */
  now: string;
  timeZone: string;
  todayKey: string;
  /** First day of the week to look at (local key). */
  weekStart: string;
  /** Open tasks and tasks finished recently. */
  tasks: readonly Task[];
  /** Habits with check-ins covering the week. */
  habits: readonly Habit[];
  events: readonly Commitment[];
  areas: readonly LifeAreaRecord[];
  goals: readonly Goal[];
};

export type WinDay = {
  date: string;
  tasks: number;
  habits: number;
  sessions: number;
  isToday: boolean;
  /** Still ahead: drawn faint, never as empty. */
  future: boolean;
};

export type DoneTask = { id: string; title: string; date: string; priority: TaskPriority; color: string; area: string | null; goalId: string | null };

export type HabitWeek = {
  id: string;
  title: string;
  cadence: string;
  /** Check-ins this week, capped at the target for the ring. */
  done: number;
  target: number;
  /** Every planned check-in this week happened. */
  met: boolean;
  days: { date: string; done: boolean; planned: boolean; future: boolean }[];
};

export type AreaWin = { areaId: string | null; name: string; color: string; minutes: number };
export type GoalWin = { id: string; title: string; progress: number | null; tasks: number; color: string };

export type Highlight = { kind: "task" | "habit" | "focus" | "area"; title: string; detail: string };

export type WeekWins = {
  weekStart: string;
  weekEnd: string;
  /** The week that contains today. */
  current: boolean;
  days: WinDay[];
  tasks: DoneTask[];
  habits: HabitWeek[];
  habitCheckIns: number;
  /** Whitespace sessions marked done or partly done. */
  sessions: { count: number; minutes: number };
  /** Past calendar time and finished sessions, by area, largest first. */
  areas: AreaWin[];
  areaMinutes: number;
  goals: GoalWin[];
  /** Tasks done + habit check-ins + sessions finished. */
  total: number;
  highlight: Highlight | null;
  headline: string;
  subline: string;
};

const PRIORITY_RANK: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 };
const MAX_LIST = 40;

const colorFor = (a: { color: AreaColor } | null | undefined) => areaColors(a ?? null).color;

export function buildWeekWins(input: WinsInput): WeekWins {
  const tz = input.timeZone;
  const weekEnd = addDaysToKey(input.weekStart, 6);
  const dates = Array.from({ length: 7 }, (_, i) => addDaysToKey(input.weekStart, i));
  const inWeek = (d: string) => d >= input.weekStart && d <= weekEnd;
  const current = inWeek(input.todayKey);
  const nowMs = Date.parse(input.now);

  // ---- Tasks checked off ----
  const tasks: DoneTask[] = input.tasks
    .filter((t) => t.completedAt && inWeek(dateKeyInZone(new Date(t.completedAt), tz)))
    .map((t) => {
      const area = areaOf(input.areas, t);
      return {
        id: t.id,
        title: t.title,
        date: dateKeyInZone(new Date(t.completedAt!), tz),
        priority: t.priority,
        color: colorFor(area),
        area: area?.name ?? null,
        goalId: t.goalId ?? null,
      };
    })
    .sort((a, b) => (a.date === b.date ? PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] : a.date < b.date ? -1 : 1));

  // ---- Habits ----
  const habits: HabitWeek[] = input.habits.map((h) => {
    const created = h.createdAt ? dateKeyInZone(new Date(h.createdAt), tz) : null;
    const logged = new Set(h.completedOn);
    const days = dates.map((date) => ({
      date,
      done: logged.has(date),
      planned: isScheduledOn(h.cadence, date) && (!created || date >= created),
      future: date > input.todayKey,
    }));
    // Weekly targets ask for N check-ins on any day. Daily and specific-day
    // habits count their planned days (only from the day the habit started).
    const weekly = h.cadence.type === "weekly";
    const target = weekly ? weeklyTarget(h.cadence) : Math.max(1, days.filter((d) => d.planned).length);
    const done = Math.min(target, days.filter((d) => d.done && (weekly || d.planned)).length);
    return { id: h.id, title: h.title, cadence: cadenceLabel(h.cadence), done, target, met: done > 0 && done >= target, days };
  });
  const habitCheckIns = input.habits.reduce((n, h) => n + h.completedOn.filter(inWeek).length, 0);

  // ---- Sessions finished, and time per area so far ----
  const from = startOfDayInZone(input.weekStart, tz);
  const to = startOfDayInZone(addDaysToKey(input.weekStart, 7), tz);
  const finished = expandEvents(
    input.events.filter((e) => isSession(e) && (e.outcome === "done" || e.outcome === "partial")),
    from,
    to,
    tz,
  );
  const sessionsPerDay = new Map<string, number>();
  for (const o of finished) {
    const d = dateKeyInZone(o.start, tz);
    sessionsPerDay.set(d, (sessionsPerDay.get(d) ?? 0) + 1);
  }
  const untilMs = Math.min(to.getTime(), Math.max(from.getTime(), nowMs));
  const past = areaTimeBetween({ now: input.now, timeZone: tz, weekStartsOn: 1, events: input.events, tasks: input.tasks, areas: input.areas }, from.getTime(), untilMs);
  const areas: AreaWin[] = past.areas
    .map((a) => ({ areaId: a.areaId, name: a.name, color: a.areaId ? areaColors(a.color ? { color: a.color } : null).color : "var(--ink-3)", minutes: a.calendar + a.done + a.partial }))
    .filter((a) => a.minutes >= 15)
    .sort((a, b) => Number(a.name === UNASSIGNED) - Number(b.name === UNASSIGNED) || b.minutes - a.minutes);
  const sessions = { count: finished.length, minutes: past.totals.done + past.totals.partial };

  // ---- Goals moved forward by finished tasks ----
  const goals: GoalWin[] = input.goals
    .map((g) => ({
      id: g.id,
      title: g.title,
      progress: typeof g.progress === "number" ? g.progress : null,
      tasks: tasks.filter((t) => t.goalId === g.id).length,
      color: colorFor(areaOf(input.areas, g)),
    }))
    .filter((g) => g.tasks > 0);

  const days: WinDay[] = dates.map((date) => ({
    date,
    tasks: tasks.filter((t) => t.date === date).length,
    habits: input.habits.reduce((n, h) => n + (h.completedOn.includes(date) ? 1 : 0), 0),
    sessions: sessionsPerDay.get(date) ?? 0,
    isToday: date === input.todayKey,
    future: date > input.todayKey,
  }));

  const total = tasks.length + habitCheckIns + sessions.count;
  const highlight = pickHighlight(tasks, habits, sessions, areas);
  const { headline, subline } = headlines({ total, current, tasks, habits, sessions, highlight, todayKey: input.todayKey, weekStart: input.weekStart });

  return {
    weekStart: input.weekStart,
    weekEnd,
    current,
    days,
    tasks: tasks.slice(0, MAX_LIST),
    habits,
    habitCheckIns,
    sessions,
    areas,
    areaMinutes: areas.reduce((n, a) => n + a.minutes, 0),
    goals,
    total,
    highlight,
    headline,
    subline,
  };
}

/** The one thing worth calling out: a big task, a habit kept every planned day, real focus time. */
function pickHighlight(tasks: DoneTask[], habits: HabitWeek[], sessions: WeekWins["sessions"], areas: AreaWin[]): Highlight | null {
  const big = [...tasks].reverse().find((t) => t.priority === "high");
  if (big) return { kind: "task", title: big.title, detail: `Finished ${shortDate(big.date)}. High priority, done.` };
  const kept = habits.filter((h) => h.met && h.target >= 3).sort((a, b) => b.target - a.target)[0];
  if (kept) return { kind: "habit", title: kept.title, detail: kept.target === 7 ? "Every day this week." : `All ${kept.target} planned check-ins.` };
  if (sessions.minutes >= 60) return { kind: "focus", title: `${duration(sessions.minutes)} of focused work`, detail: `Across ${sessions.count} session${sessions.count === 1 ? "" : "s"} you finished.` };
  if (tasks.length) {
    const t = tasks[tasks.length - 1];
    return { kind: "task", title: t.title, detail: `Checked off ${shortDate(t.date)}.` };
  }
  const top = areas.find((a) => a.areaId);
  if (top && top.minutes >= 120) return { kind: "area", title: top.name, detail: `${duration(top.minutes)} on your calendar so far.` };
  return null;
}

function headlines(w: {
  total: number;
  current: boolean;
  tasks: DoneTask[];
  habits: HabitWeek[];
  sessions: WeekWins["sessions"];
  highlight: Highlight | null;
  todayKey: string;
  weekStart: string;
}): { headline: string; subline: string } {
  if (w.total === 0) {
    if (w.current && w.todayKey <= addDaysToKey(w.weekStart, 1)) return { headline: "A fresh week.", subline: "Nothing checked off yet. The first win is one tap away." };
    return w.current
      ? { headline: "A quiet week so far.", subline: "Rest counts too. Check something off and it shows up here." }
      : { headline: "A quiet week.", subline: "Rest counts too." };
  }
  const label = w.total >= 15 ? "A big week." : w.total >= 6 ? "A solid week." : "Good momentum.";
  const parts: string[] = [];
  if (w.tasks.length) parts.push(`${w.tasks.length} task${w.tasks.length === 1 ? "" : "s"} done`);
  const met = w.habits.filter((h) => h.met).length;
  const checkIns = w.habits.reduce((n, h) => n + h.days.filter((d) => d.done).length, 0);
  if (checkIns) parts.push(met ? `${met} habit${met === 1 ? "" : "s"} kept` : `${checkIns} habit check-in${checkIns === 1 ? "" : "s"}`);
  if (w.sessions.minutes >= 30) parts.push(`${duration(w.sessions.minutes)} focused`);
  return { headline: label, subline: parts.length ? `${sentence(parts)}${w.current ? " so far" : ""}.` : "" };
}

function sentence(parts: string[]): string {
  const s = parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const DAY = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
const dayName = (key: string) => DAY.format(new Date(`${key}T12:00:00Z`));

/** One line per habit for the assistant: what's done this week, today's state. Facts only. */
export function habitLines(w: WeekWins): string[] {
  return w.habits.map((h) => {
    const done = h.days.filter((d) => d.done).map((d) => dayName(d.date));
    const today = w.current ? (h.days.find((d) => d.date === w.days.find((x) => x.isToday)?.date)?.done ? "checked off today" : "not checked off today yet") : null;
    return [
      `${h.title} (${h.cadence.toLowerCase()})`,
      `${h.done} of ${h.target} this week${h.met ? ", all planned check-ins done" : ""}`,
      done.length ? `done ${done.join(", ")}` : "no check-ins yet this week",
      today,
    ]
      .filter(Boolean)
      .join("; ");
  });
}

/** The week's wins as fact lines for the assistant. The same numbers as the Insights page. */
export function winsLines(w: WeekWins, label: string): string[] {
  const lines = [`${label} (${shortDate(w.weekStart)} to ${shortDate(w.weekEnd)}${w.current ? ", so far" : ""}): ${w.total} wins. ${w.headline} ${w.subline}`.trim()];
  if (w.tasks.length) {
    const names = w.tasks.slice(0, 12).map((t) => `${t.title}${t.priority === "high" ? " (high priority)" : ""}`);
    lines.push(`Tasks checked off (${w.tasks.length}): ${names.join(", ")}${w.tasks.length > 12 ? ", and more" : ""}.`);
  } else lines.push("Tasks checked off: none.");
  if (w.habits.length) {
    const kept = w.habits.filter((h) => h.met).map((h) => h.title);
    lines.push(`Habit check-ins: ${w.habitCheckIns}.${kept.length ? ` Every planned check-in done: ${kept.join(", ")}.` : ""}`);
  }
  if (w.sessions.count) lines.push(`Whitespace sessions finished: ${w.sessions.count} (${duration(w.sessions.minutes)}).`);
  if (w.areas.length) lines.push(`Time on the calendar so far, by area (past events and finished sessions): ${w.areas.slice(0, 6).map((a) => `${a.name} ${duration(a.minutes)}`).join(", ")}.`);
  if (w.goals.length) lines.push(`Goals moved forward: ${w.goals.map((g) => `${g.title} (${g.tasks} task${g.tasks === 1 ? "" : "s"} done)`).join(", ")}.`);
  if (w.highlight) lines.push(`Biggest win: ${w.highlight.title}. ${w.highlight.detail}`);
  return lines;
}
