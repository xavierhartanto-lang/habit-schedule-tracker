import { describe, expect, it } from "vitest";

import type { Habit } from "@/lib/domain/types";
import { assessIntent, type ActionSpec } from "../assess";
import { buildPlan, type BuildInput } from "../build-plan";
import { toOp } from "../ops";
import { habitLine } from "../planner-prompt";
import { NOW, PREFS, date, intent, uuid, weekCalendar, world } from "./fixtures";

// TODAY in the fixtures is Wednesday 2026-11-18.

function habit(partial: Partial<Habit> = {}): Habit {
  return {
    id: uuid(),
    title: "Morning run",
    area: null,
    lifeAreaId: null,
    description: null,
    cadence: { type: "specific_days", days: ["mo", "we", "fr"] },
    completedOn: [],
    createdAt: "2026-10-01T00:00:00Z",
    ...partial,
  };
}

function setup(h = habit()) {
  const w = world();
  w.refs.habits.set("h1", h);
  return { w, h };
}

function build(spec: { spec: ActionSpec; explicit: boolean }, w: ReturnType<typeof world>, actionId: string | null = "a1"): ReturnType<typeof buildPlan> {
  const input: BuildInput = {
    now: NOW.toISOString(),
    world: w,
    preferences: PREFS,
    events: weekCalendar(),
    openTasks: [],
    busy: [],
    specs: [{ ...spec, actionId }],
    sourceMessageId: null,
  };
  return buildPlan(input);
}

function ready(i: ReturnType<typeof intent>, w: ReturnType<typeof world>) {
  const a = assessIntent(i, w);
  if (a.status !== "ready") throw new Error(`not ready: ${JSON.stringify(a)}`);
  return { spec: a.spec, explicit: i.explicit };
}

describe("habits in chat", () => {
  it('"I went for my run" checks today off right away, with Undo', () => {
    const { w, h } = setup();
    const plan = build(ready(intent({ type: "log_habit", title: "Morning run", target_name: "my run", target_ref: "h1", evidence: "I went for my run", explicit: true }), w), w);
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0]).toMatchObject({ action: "log_habit", autoApply: true, targetId: h.id, payload: { habitId: h.id, date: "2026-11-18", done: true } });
    expect(plan.items[0].display.detail).toBe("Done · Today");
    const op = toOp({ id: uuid(), action: "log_habit", payload: plan.items[0].payload });
    expect(op.ok && op.op).toMatchObject({ op: "log_habit", id: h.id, date: "2026-11-18", done: true });
  });

  it("a plain weekday means the last one, never a day ahead", () => {
    const { w } = setup();
    // Monday, two days ago.
    const mon = assessIntent(intent({ type: "log_habit", target_ref: "h1", target_name: "run", evidence: "I ran Monday", date: date({ weekday: "mo" }) }), w);
    expect(mon.status === "ready" && mon.spec.kind === "habit_log" && mon.spec.date).toBe("2026-11-16");
    // Friday hasn't happened yet this week, so "Friday" is last Friday.
    const fri = assessIntent(intent({ type: "log_habit", target_ref: "h1", target_name: "run", evidence: "I ran Friday", date: date({ weekday: "fr" }) }), w);
    expect(fri.status === "ready" && fri.spec.kind === "habit_log" && fri.spec.date).toBe("2026-11-13");
    // Tomorrow can't be checked off.
    const tomorrow = assessIntent(intent({ type: "log_habit", target_ref: "h1", target_name: "run", evidence: "mark my run done tomorrow", date: date({ day_offset: 1 }) }), w);
    expect(tomorrow.status).toBe("skip");
  });

  it("unchecking takes a check-off back; nothing to change says so", () => {
    const { w, h } = setup(habit({ completedOn: ["2026-11-18"] }));
    const plan = build(ready(intent({ type: "unlog_habit", target_ref: "h1", target_name: "run", evidence: "I didn't actually run today", explicit: true }), w), w);
    expect(plan.items[0]).toMatchObject({ action: "log_habit", autoApply: true, payload: { habitId: h.id, done: false } });

    const again = build(ready(intent({ type: "log_habit", target_ref: "h1", target_name: "run", evidence: "I ran today", explicit: true }), w), w);
    expect(again.items).toHaveLength(0);
    expect(again.notes.join(" ")).toMatch(/already checked off/);
  });

  it("\"did all my habits today\" checks each one off", () => {
    const w = world();
    const a = habit({ title: "Read 20 minutes", cadence: { type: "daily" } });
    const b = habit({ title: "Stretch", cadence: { type: "daily" } });
    w.refs.habits.set("h1", a);
    w.refs.habits.set("h2", b);
    for (const ref of ["h1", "h2"]) {
      const r = assessIntent(intent({ type: "log_habit", target_ref: ref, target_name: "all my habits", evidence: "did all my habits today", explicit: true }), w);
      expect(r.status).toBe("ready");
    }
  });

  it("removing a habit is done now (archived, Undo brings it back)", () => {
    const { w, h } = setup();
    const plan = build(ready(intent({ type: "remove_habit", target_ref: "h1", target_name: "running habit", evidence: "remove my running habit", explicit: true }), w), w);
    expect(plan.items[0]).toMatchObject({ action: "remove_habit", autoApply: true, commanded: true, targetId: h.id });
    const op = toOp({ id: uuid(), action: "remove_habit", payload: plan.items[0].payload });
    expect(op.ok && op.op).toMatchObject({ op: "archive_habit", id: h.id });
  });

  it("renames a habit without touching how often", () => {
    const { w, h } = setup();
    const plan = build(ready(intent({ type: "update_habit", title: "Evening Run", target_ref: "h1", target_name: "morning run", evidence: "rename morning run to evening run", explicit: true }), w), w);
    expect(plan.items[0]).toMatchObject({ action: "update_habit", autoApply: true, payload: { habitId: h.id, title: "Evening Run", cadence: null } });
    const op = toOp({ id: uuid(), action: "update_habit", payload: plan.items[0].payload });
    expect(op.ok && op.op).toMatchObject({ op: "update_habit", patch: { title: "Evening Run" } });
    expect(op.ok && "cadence" in (op.op.patch as object)).toBe(false);
  });

  it("changing how often still works", () => {
    const { w } = setup();
    const plan = build(ready(intent({ type: "update_habit", target_ref: "h1", target_name: "run", evidence: "make my run every day", cadence: "daily", explicit: true }), w), w);
    const op = toOp({ id: uuid(), action: "update_habit", payload: plan.items[0].payload });
    expect(op.ok && op.op).toMatchObject({ op: "update_habit", patch: { cadence: "daily" } });
  });

  it("Whitespace's own check-off suggestion waits for a tap", () => {
    const { w } = setup();
    const plan = build(ready(intent({ type: "log_habit", target_ref: "h1", target_name: "run", evidence: "run" }), w), w, null);
    expect(plan.items[0]).toMatchObject({ action: "log_habit", autoApply: false });
  });

  it("the planner sees today's state", () => {
    expect(habitLine(habit({ completedOn: ["2026-11-18"] }), "2026-11-18")).toBe("Morning run (mon, wed, fri, checked off today)");
    expect(habitLine(habit(), "2026-11-18")).toMatch(/not checked off today/);
  });
});
