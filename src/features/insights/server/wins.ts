import "server-only";

import { listEventsForRange } from "@/lib/db/events";
import { listGoals } from "@/lib/db/goals";
import { listActiveHabits } from "@/lib/db/habits";
import { listTasks } from "@/lib/db/tasks";
import type { LifeAreaRecord } from "@/lib/domain/types";
import { buildWeekWins, habitLines, winsLines, type WeekWins } from "@/lib/insights/wins";
import { addDaysToKey, startOfDayInZone, startOfWeekKey } from "@/lib/scheduling/zoned";

/**
 * The real records behind the Insights celebration page and the
 * assistant's answers about the week. Read as the signed-in user (RLS);
 * the numbers come from lib/insights/wins.ts.
 */

export type WinsCtx = { userId: string; timeZone: string; weekStartsOn: 0 | 1; todayKey: string; areas: LifeAreaRecord[] };

export type WinsData = { thisWeek: WeekWins; lastWeek: WeekWins };

export async function loadWins(ctx: WinsCtx, now = new Date()): Promise<WinsData> {
  const current = startOfWeekKey(ctx.todayKey, ctx.weekStartsOn);
  const previous = addDaysToKey(current, -7);
  const [{ events }, tasks, habits, goals] = await Promise.all([
    listEventsForRange(ctx.userId, {
      from: startOfDayInZone(previous, ctx.timeZone).toISOString(),
      to: startOfDayInZone(addDaysToKey(current, 7), ctx.timeZone).toISOString(),
    }),
    // Two weeks back and a day of margin for time zones.
    listTasks(ctx.userId, { doneWithinDays: 16 }),
    listActiveHabits(ctx.userId, { from: previous, to: addDaysToKey(current, 6) }),
    listGoals(ctx.userId, { status: "active", limit: 30 }).catch(() => []),
  ]);
  const base = { now: now.toISOString(), timeZone: ctx.timeZone, todayKey: ctx.todayKey, tasks, habits, events, areas: ctx.areas, goals };
  return {
    thisWeek: buildWeekWins({ ...base, weekStart: current }),
    lastWeek: buildWeekWins({ ...base, weekStart: previous }),
  };
}

/** For the assistant: habits this week, and what got done this week and last. */
export async function winsContext(ctx: WinsCtx, now = new Date()): Promise<{ habits: string[]; week: string[] }> {
  const { thisWeek, lastWeek } = await loadWins(ctx, now);
  return {
    habits: habitLines(thisWeek),
    week: [...winsLines(thisWeek, "This week"), ...winsLines(lastWeek, "Last week")],
  };
}
