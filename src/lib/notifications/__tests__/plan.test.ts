import { describe, expect, it } from "vitest";
import type { DailyBrief, Recommendation } from "@/features/proactive/types";
import type { CheckInItem } from "@/features/home/adaptive/types";
import {
  DAILY_CAP,
  DEFAULT_NOTIFICATION_SETTINGS,
  checkInKey,
  conflictKey,
  inSendWindow,
  morningKey,
  planNotification,
  type PlanInput,
} from "../plan";

const TZ = "America/Los_Angeles";
const TODAY = "2026-12-02";
/** 2026-12-02 at HH:MM in Los Angeles (UTC-8). */
const at = (hhmm: string) => new Date(`${TODAY}T${hhmm}:00-08:00`);

let n = 0;
const rec = (over: Partial<Recommendation> = {}): Recommendation => ({
  id: `00000000-0000-4000-8000-0000000000${String(++n).padStart(2, "0")}`,
  kind: "commitment_conflict",
  priority: "high",
  status: "open",
  title: "Debate overlaps Soccer",
  reason: "They overlap by 30 min.",
  message: "Thursday at 4:00 PM: “Debate” overlaps “Soccer”. I'd skip Soccer that day. Want me to?",
  facts: [],
  target: { taskId: null, commitmentIds: ["a", "b"], date: "2026-12-03" },
  actions: [],
  dedupeKey: `commitment_conflict:a:b:${n}`,
  planId: null,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  lastShownAt: null,
  raisedRecently: false,
  ...over,
});

const brief = (over: Partial<DailyBrief> = {}): DailyBrief => ({
  date: TODAY,
  timeZone: TZ,
  events: [{ id: "e1", title: "Chem lab", start: "2026-12-02T23:30:00Z", end: "2026-12-03T00:30:00Z", allDay: false, kind: "fixed" }],
  freeMinutes: 120,
  focus: [],
  message: "Chem lab at 3:30 PM, plus 2 more.",
  action: null,
  ...over,
});

const item = (over: Partial<CheckInItem> = {}): CheckInItem => ({ taskId: "t1", title: "Chem worksheet", dateKey: TODAY, repeating: false, areaId: null, ...over });

const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  now: at("12:00"),
  timeZone: TZ,
  todayKey: TODAY,
  settings: DEFAULT_NOTIFICATION_SETTINGS,
  assistant: { proactivity: "balanced", quietHoursStart: "22:00", quietHoursEnd: "07:00" },
  brief: brief(),
  checkIns: [],
  recommendations: [],
  sentKeys: new Set(),
  sentToday: 0,
  ...over,
});

describe("send window", () => {
  it("opens at the chosen time and closes three hours later", () => {
    expect(inSendWindow(at("07:29"), TZ, "07:30")).toBe(false);
    expect(inSendWindow(at("07:30"), TZ, "07:30")).toBe(true);
    expect(inSendWindow(at("10:29"), TZ, "07:30")).toBe(true);
    expect(inSendWindow(at("10:30"), TZ, "07:30")).toBe(false);
  });
});

describe("morning plan", () => {
  it("sends the brief once, inside the window", () => {
    const n1 = planNotification(input({ now: at("07:45") }));
    expect(n1).toMatchObject({ kind: "morning", dedupeKey: morningKey(TODAY), title: "Wednesday, Dec 2", body: "Chem lab at 3:30 PM, plus 2 more." });
    expect(planNotification(input({ now: at("07:45"), sentKeys: new Set([morningKey(TODAY)]) }))).toBeNull();
  });

  it("never says good morning in the afternoon", () => {
    expect(planNotification(input({ now: at("14:00") }))).toBeNull();
  });

  it("skips an empty day", () => {
    expect(planNotification(input({ now: at("07:45"), brief: brief({ events: [], focus: [] }) }))).toBeNull();
  });

  it("respects the switch", () => {
    expect(planNotification(input({ now: at("07:45"), settings: { ...DEFAULT_NOTIFICATION_SETTINGS, morningEnabled: false } }))).toBeNull();
  });

  it("waits for quiet hours to end", () => {
    const quietUntil8 = { proactivity: "balanced" as const, quietHoursStart: "22:00", quietHoursEnd: "08:00" };
    expect(planNotification(input({ now: at("07:45"), assistant: quietUntil8 }))).toBeNull();
    expect(planNotification(input({ now: at("08:00"), assistant: quietUntil8 }))?.kind).toBe("morning");
  });
});

describe("check-ins", () => {
  it("asks once, in the evening, and never says overdue", () => {
    const n1 = planNotification(input({ now: at("20:05"), checkIns: [item()] }));
    expect(n1).toMatchObject({ kind: "check_in", title: "Quick check", body: "Did you get to “Chem worksheet”?" });
    expect(n1?.body).not.toMatch(/overdue|late|behind/i);
    expect(planNotification(input({ now: at("20:20"), checkIns: [item()], sentKeys: new Set([checkInKey(item())]) }))).toBeNull();
  });

  it("groups several into one", () => {
    const items = [item(), item({ taskId: "t2", title: "Essay outline" }), item({ taskId: "t3", title: "Lab report", dateKey: "2026-12-01" })];
    const n1 = planNotification(input({ now: at("20:05"), checkIns: items }));
    expect(n1?.body).toBe("Did you get to “Chem worksheet” and 2 more?");
    expect(n1?.covers).toEqual([checkInKey(items[1]), checkInKey(items[2])]);
  });

  it("leaves older ones to Home", () => {
    expect(planNotification(input({ now: at("20:05"), checkIns: [item({ dateKey: "2026-11-28" })] }))).toBeNull();
  });

  it("only inside its window", () => {
    expect(planNotification(input({ now: at("18:00"), checkIns: [item()] }))).toBeNull();
  });
});

describe("calendar clashes", () => {
  it("sends the engine's proposed fix and points Home to the rest", () => {
    const recs = [rec(), rec({ priority: "medium", target: { taskId: null, commitmentIds: [], date: "2026-12-05" } })];
    const n1 = planNotification(input({ recommendations: recs }));
    expect(n1).toMatchObject({ kind: "conflict", dedupeKey: conflictKey(recs[0]), covers: [conflictKey(recs[1])], title: "Debate overlaps Soccer" });
    expect(n1?.body).toContain("Want me to?");
    expect(n1?.body).toContain("(+1 more on Home)");
  });

  it("outranks the morning plan, which follows on the next run", () => {
    const c = rec();
    expect(planNotification(input({ now: at("07:30"), recommendations: [c] }))?.kind).toBe("conflict");
    expect(planNotification(input({ now: at("07:45"), recommendations: [c], sentKeys: new Set([conflictKey(c)]) }))?.kind).toBe("morning");
  });

  it("stays quiet for low priority, far-off, or already-sent clashes", () => {
    expect(planNotification(input({ recommendations: [rec({ priority: "low" })] }))).toBeNull();
    expect(planNotification(input({ recommendations: [rec({ target: { taskId: null, commitmentIds: [], date: "2026-12-20" } })] }))).toBeNull();
    const c = rec();
    expect(planNotification(input({ recommendations: [c], sentKeys: new Set([conflictKey(c)]) }))).toBeNull();
  });

  it("only high priority at the Minimal level", () => {
    const minimal = { proactivity: "minimal" as const, quietHoursStart: null, quietHoursEnd: null };
    expect(planNotification(input({ assistant: minimal, recommendations: [rec({ priority: "medium" })] }))).toBeNull();
    expect(planNotification(input({ assistant: minimal, recommendations: [rec({ priority: "high" })] }))?.kind).toBe("conflict");
  });

  it("ignores other suggestion kinds", () => {
    expect(planNotification(input({ recommendations: [rec({ kind: "deadline_soon" })] }))).toBeNull();
  });
});

describe("calm limits", () => {
  it("stops at the daily cap", () => {
    expect(planNotification(input({ recommendations: [rec()], sentToday: DAILY_CAP }))).toBeNull();
  });

  it("stays silent in quiet hours", () => {
    expect(planNotification(input({ now: at("23:00"), recommendations: [rec()] }))).toBeNull();
  });
});
