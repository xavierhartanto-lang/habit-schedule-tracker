import type { Habit, TaskPriority } from "@/lib/domain/types";
import { isScheduledOn, weekProgress } from "@/lib/domain/habits";
import { startOfWeekKey } from "@/lib/scheduling/zoned";
import type { CelebrationRequest } from "./rules";

/** What the server knows right after a task is checked off. Returned by setTaskDone. */
export type TaskFinish = {
  id: string;
  title: string;
  priority: TaskPriority;
  repeats: boolean;
  /** The bigger task, when this was one of its steps. */
  parent: { id: string; title: string; steps: number; stepsLeft: number } | null;
  /** Was this task due today, and how many tasks due today are still open. */
  dueToday: boolean;
  dueTodayLeft: number;
  dueTodayTotal: number;
  day: string;
};

/** Everything a finished task could celebrate. The layer shows only the biggest one that passes the rules. */
export function taskFinishRequests(f: TaskFinish, via: "check" | "checkin" = "check"): CelebrationRequest[] {
  const out: CelebrationRequest[] = [];
  if (f.repeats) out.push({ kind: "task_repeat", title: f.title, detail: "Back next time" });
  else out.push({ kind: via === "checkin" ? "checkin_yes" : "task_done", title: f.title });
  if (f.priority === "high" && !f.repeats) out.push({ kind: "task_high", title: f.title });
  if (f.parent && f.parent.stepsLeft === 0 && f.parent.steps >= 2) {
    out.push({ kind: "steps_done", title: f.parent.title, detail: `${f.parent.steps} of ${f.parent.steps} steps`, key: `steps_done:${f.parent.id}` });
  }
  if (f.dueToday && f.dueTodayLeft === 0 && f.dueTodayTotal >= 2) {
    out.push({ kind: "list_clear", title: "All clear", detail: `${f.dueTodayTotal} tasks done today` });
  }
  return out;
}

/**
 * Habits celebrate milestones only; a single check is just a tick.
 * `before` is the list as it was, `habitId`/`date` the cell just checked.
 */
export function habitCheckRequests(input: {
  before: Habit[];
  habitId: string;
  date: string;
  todayKey: string;
  weekStartsOn: 0 | 1;
}): CelebrationRequest[] {
  const { before, habitId, date, todayKey, weekStartsOn } = input;
  const habit = before.find((h) => h.id === habitId);
  if (!habit || habit.completedOn.includes(date)) return [];
  const after = before.map((h) => (h.id === habitId ? { ...h, completedOn: [...h.completedOn, date] } : h));
  const out: CelebrationRequest[] = [];

  // Weekly target, counted in the week that holds today. Specific-day and daily habits count too.
  const p0 = weekProgress(habit, todayKey, weekStartsOn);
  const p1 = weekProgress(after.find((h) => h.id === habitId)!, todayKey, weekStartsOn);
  if (p1.done > p0.done && p1.target > 1 && p0.done < p0.target && p1.done >= p1.target) {
    out.push({
      kind: "habit_week",
      title: habit.title,
      detail: `${p1.target} of ${p1.target} this week`,
      key: `habit_week:${habit.id}:${startOfWeekKey(todayKey, weekStartsOn)}`,
    });
  }

  // Every habit planned for today, done. Needs at least two to mean something.
  if (date === todayKey) {
    // Flexible "N× a week" habits aren't due on any given day, so they don't count here.
    const planned = after.filter((h) => h.cadence.type !== "weekly" && isScheduledOn(h.cadence, todayKey));
    if (planned.length >= 2 && planned.some((h) => h.id === habitId) && planned.every((h) => h.completedOn.includes(todayKey))) {
      out.push({ kind: "habits_all", title: "Every habit, done today", detail: `${planned.length} of ${planned.length} checked` });
    }
  }
  return out;
}
