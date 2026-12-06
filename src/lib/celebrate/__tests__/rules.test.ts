import { describe, expect, it } from "vitest";
import { decide, decideBatch, emptyState, LIMITS, type CelebrationMode, type CelebrationRequest, type CelebrationState } from "../rules";
import { habitCheckRequests, taskFinishRequests, type TaskFinish } from "../finish";
import type { Habit } from "@/lib/domain/types";

const DAY = "2026-12-07";
const T0 = Date.UTC(2026, 11, 7, 15);
const task = (title = "Chem lab"): CelebrationRequest => ({ kind: "task_done", title });

function run(reqs: CelebrationRequest[][], times: number[], mode: CelebrationMode = "full", start: CelebrationState = emptyState(DAY)) {
  let state = start;
  return reqs.map((batch, i) => {
    const r = decideBatch(batch, state, { now: times[i], day: DAY, mode });
    state = r.state;
    return r.shown ? `${r.shown.req.kind}:${r.shown.tier}` : "tick";
  });
}

describe("celebration rules", () => {
  it("shows a toast for a finished task", () => {
    expect(run([[task()]], [T0])).toEqual(["task_done:toast"]);
  });

  it("needs breathing room between plain toasts", () => {
    expect(run([[task()], [task()], [task()]], [T0, T0 + 4_000, T0 + 65_000])).toEqual(["task_done:toast", "tick", "task_done:toast"]);
  });

  it("falls back to ticks during a check-off spree", () => {
    const times = [T0, T0 + 12_000, T0 + 24_000, T0 + 36_000];
    expect(run([[task()], [task()], [task()], [task()]], times)).toEqual(["task_done:toast", "task_done:toast", "tick", "tick"]);
  });

  it("caps plain toasts per day", () => {
    const times = Array.from({ length: LIMITS.toastsPerDay + 2 }, (_, i) => T0 + i * 5 * 60_000);
    const out = run(times.map(() => [task()]), times);
    expect(out.filter((x) => x !== "tick")).toHaveLength(LIMITS.toastsPerDay);
  });

  it("keeps big moments rare and spaced", () => {
    const goal = (n: number): CelebrationRequest => ({ kind: "goal_done", title: `Goal ${n}` });
    const times = [T0, T0 + 60_000, T0 + 20 * 60_000, T0 + 40 * 60_000, T0 + 60 * 60_000];
    expect(run(times.map((_, i) => [goal(i)]), times)).toEqual([
      "goal_done:moment",
      "goal_done:toast",
      "goal_done:moment",
      "goal_done:moment",
      "goal_done:toast",
    ]);
  });

  it("gives a high-priority task the big card at most every two hours", () => {
    const high = [task("Essay"), { kind: "task_high", title: "Essay" } as CelebrationRequest];
    const times = [T0, T0 + 30 * 60_000, T0 + 3 * 60 * 60_000];
    expect(run([high, high, high], times)).toEqual(["task_high:moment", "task_high:toast", "task_high:moment"]);
  });

  it("fires once-per-day moments once", () => {
    const clear: CelebrationRequest = { kind: "list_clear", title: "Today's list is clear" };
    expect(run([[clear], [clear]], [T0, T0 + 60 * 60_000])).toEqual(["list_clear:moment", "tick"]);
  });

  it("resets daily counts on a new day", () => {
    const clear: CelebrationRequest = { kind: "list_clear", title: "x" };
    const a = decide(clear, emptyState(DAY), { now: T0, day: DAY, mode: "full" });
    const b = decide(clear, a.state, { now: T0 + 86_400_000, day: "2026-12-08", mode: "full" });
    expect(b.tier).toBe("moment");
  });

  it("picks the biggest of simultaneous requests", () => {
    const f: TaskFinish = { id: "t", title: "Essay", priority: "high", repeats: false, parent: null, dueToday: true, dueTodayLeft: 0, dueTodayTotal: 3, day: DAY };
    expect(run([taskFinishRequests(f)], [T0])).toEqual(["list_clear:moment"]);
  });

  it("subtle mode keeps milestones as toasts and drops everyday ones", () => {
    expect(run([[task()], [{ kind: "goal_done", title: "g" }]], [T0, T0 + 60_000], "subtle")).toEqual(["tick", "goal_done:toast"]);
  });

  it("off mode shows nothing", () => {
    expect(run([[{ kind: "week_wrapped", title: "w" }]], [T0], "off")).toEqual(["tick"]);
  });
});

describe("task finish requests", () => {
  const base: TaskFinish = { id: "t", title: "Read ch. 4", priority: "medium", repeats: false, parent: null, dueToday: false, dueTodayLeft: 0, dueTodayTotal: 0, day: DAY };
  it("celebrates the last step as the whole task", () => {
    const reqs = taskFinishRequests({ ...base, parent: { id: "p", title: "History essay", steps: 4, stepsLeft: 0 } });
    expect(reqs.map((r) => r.kind)).toEqual(["task_done", "steps_done"]);
    expect(reqs[1]).toMatchObject({ title: "History essay", detail: "4 of 4 steps" });
  });
  it("needs two tasks due today before calling the list clear", () => {
    expect(taskFinishRequests({ ...base, dueToday: true, dueTodayTotal: 1 }).map((r) => r.kind)).toEqual(["task_done"]);
  });
  it("treats a repeating task as done for now", () => {
    expect(taskFinishRequests({ ...base, repeats: true, priority: "high" }).map((r) => r.kind)).toEqual(["task_repeat"]);
  });
});

describe("habit check requests", () => {
  const h = (id: string, cadence: Habit["cadence"], completedOn: string[]): Habit => ({ id, title: id, area: null, cadence, completedOn });
  // 2026-12-07 is a Monday; week starts Monday.
  it("celebrates hitting a weekly target once", () => {
    const before = [h("gym", { type: "weekly", timesPerWeek: 3 }, ["2026-12-07", "2026-12-08"])];
    const reqs = habitCheckRequests({ before, habitId: "gym", date: "2026-12-09", todayKey: "2026-12-09", weekStartsOn: 1 });
    expect(reqs).toEqual([expect.objectContaining({ kind: "habit_week", detail: "3 of 3 this week", key: "habit_week:gym:2026-12-07" })]);
  });
  it("celebrates every habit planned today being done", () => {
    const before = [h("read", { type: "daily" }, ["2026-12-07"]), h("stretch", { type: "daily" }, []), h("gym", { type: "weekly", timesPerWeek: 3 }, [])];
    const reqs = habitCheckRequests({ before, habitId: "stretch", date: "2026-12-07", todayKey: "2026-12-07", weekStartsOn: 1 });
    expect(reqs.map((r) => r.kind)).toEqual(["habits_all"]);
  });
  it("stays quiet for an ordinary check", () => {
    const before = [h("read", { type: "daily" }, []), h("stretch", { type: "daily" }, [])];
    expect(habitCheckRequests({ before, habitId: "read", date: "2026-12-07", todayKey: "2026-12-07", weekStartsOn: 1 })).toEqual([]);
  });
});
