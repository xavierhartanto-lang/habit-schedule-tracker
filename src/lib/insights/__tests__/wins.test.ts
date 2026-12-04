import { describe, expect, it } from "vitest";

import type { Habit, Task } from "@/lib/domain/types";
import { buildWeekWins, habitLines, winsLines } from "../wins";

const TZ = "America/Los_Angeles";
const base = { now: "2026-12-03T20:00:00Z", timeZone: TZ, todayKey: "2026-12-03", weekStart: "2026-11-30", events: [], areas: [], goals: [] };

const task = (title: string, completedAt: string | null, priority: Task["priority"] = "medium"): Task => ({
  id: title, title, area: null, priority, status: completedAt ? "done" : "todo", dueAt: null, estimatedMinutes: null, completedAt,
});
const habit = (title: string, cadence: Habit["cadence"], completedOn: string[]): Habit => ({
  id: title, title, area: null, description: null, cadence, completedOn, createdAt: "2026-10-01T00:00:00Z",
});

describe("week wins", () => {
  it("counts real check-offs, picks the big task, and never counts misses", () => {
    const w = buildWeekWins({
      ...base,
      tasks: [task("Lab report", "2026-12-02T03:00:00Z", "high"), task("Worksheet", "2026-12-01T18:00:00Z"), task("Old essay", "2026-11-20T18:00:00Z"), task("Open", null)],
      habits: [habit("Run", { type: "specific_days", days: ["mo", "we", "fr"] }, ["2026-11-30", "2026-12-02"]), habit("Read", { type: "daily" }, ["2026-12-01"])],
    });
    expect(w.tasks.map((t) => t.title)).toEqual(["Lab report", "Worksheet"]);
    // 7 PM Dec 1 in LA is Dec 2 UTC: it counts on Dec 1 locally.
    expect(w.tasks[0].date).toBe("2026-12-01");
    expect(w.habitCheckIns).toBe(3);
    expect(w.total).toBe(5);
    expect(w.highlight).toMatchObject({ kind: "task", title: "Lab report" });
    expect(w.days.find((d) => d.date === "2026-12-01")).toMatchObject({ tasks: 2, habits: 1 });
    expect(w.days.filter((d) => d.future).map((d) => d.date)).toEqual(["2026-12-04", "2026-12-05", "2026-12-06"]);
    const run = w.habits.find((h) => h.title === "Run")!;
    expect(run).toMatchObject({ done: 2, target: 3, met: false });
    const text = [...winsLines(w, "This week"), ...habitLines(w)].join(" ");
    expect(text).not.toMatch(/miss|behind|overdue|late|streak/i);
  });

  it("a quiet week gets a calm line", () => {
    const w = buildWeekWins({ ...base, todayKey: "2026-11-30", tasks: [], habits: [] });
    expect(w.headline).toBe("A fresh week.");
    expect(w.highlight).toBeNull();
  });

  it("a habit kept every planned day is the highlight when no big task was done", () => {
    const w = buildWeekWins({ ...base, weekStart: "2026-11-23", tasks: [], habits: [habit("Piano", { type: "weekly", timesPerWeek: 4 }, ["2026-11-23", "2026-11-24", "2026-11-26", "2026-11-28", "2026-11-29"])] });
    expect(w.habits[0]).toMatchObject({ done: 4, target: 4, met: true });
    expect(w.highlight).toMatchObject({ kind: "habit", title: "Piano" });
  });
});
