import { describe, expect, it } from "vitest";

import { assessIntent } from "../assess";
import { resolveDateRef } from "../dates";
import { nextDrafts } from "../drafts";
import { validatePlannerOutput, type Draft } from "../intents";
import { NOW, TODAY, date, intent, task, wire, world } from "./fixtures";

/**
 * Natural-language extraction, missing information and follow-ups. The
 * model's structured output is simulated with `wire(...)`; everything after
 * it (validation, merging, questions) is the real code.
 */

describe("relative dates (user's time zone)", () => {
  // TODAY is Wednesday 2026-11-18.
  it("resolves weekdays, next week, tomorrow and explicit dates", () => {
    expect(resolveDateRef({ isoDate: null, weekday: "fr", week: null, dayOffset: null }, TODAY)).toBe("2026-11-20");
    expect(resolveDateRef({ isoDate: null, weekday: "fr", week: "next", dayOffset: null }, TODAY)).toBe("2026-11-27");
    expect(resolveDateRef({ isoDate: null, weekday: "we", week: null, dayOffset: null }, TODAY)).toBe("2026-11-18");
    expect(resolveDateRef({ isoDate: null, weekday: "mo", week: null, dayOffset: null }, TODAY)).toBe("2026-11-23");
    expect(resolveDateRef({ isoDate: null, weekday: null, week: null, dayOffset: 1 }, TODAY)).toBe("2026-11-19");
    expect(resolveDateRef({ isoDate: "2026-12-03", weekday: null, week: null, dayOffset: null }, TODAY)).toBe("2026-12-03");
    expect(resolveDateRef({ isoDate: "2026-02-30", weekday: null, week: null, dayOffset: null }, TODAY)).toBeNull();
  });
});

describe("grounding and validation", () => {
  it("drops intents whose evidence is not in the user's words", () => {
    const out = validatePlannerOutput(
      {
        intents: [
          wire({ type: "create_task", title: "Buy notebook", evidence: "buy a lab notebook" }),
          wire({ type: "create_event", title: "Dentist", evidence: "dentist on monday" }),
        ],
        question: null,
      },
      { userText: "Add a task to buy a lab notebook", drafts: [] },
    );
    expect(out.intents.map((i) => i.title)).toEqual(["Buy Notebook"]);
    expect(out.dropped).toEqual([{ title: "Dentist", reason: "ungrounded" }]);
  });

  it("cleans malformed times instead of guessing", () => {
    const i = intent({ type: "create_event", title: "Practice", evidence: "x", start_time: "6pm", end_time: "7:30" });
    expect(i.startTime).toBeNull();
    expect(i.endTime).toBe("07:30");
  });
});

describe("volleyball: one question at a time, nothing asked twice", () => {
  const w = world();
  const userTurn = (text: string, wireIntents: ReturnType<typeof wire>[], drafts: Draft[]) => {
    const out = validatePlannerOutput({ intents: wireIntents, question: null }, { userText: text, drafts });
    const assessments = out.intents.map((i) => assessIntent(i, w));
    return { out, assessments, next: nextDrafts(drafts, out.consumedDrafts, assessments, NOW) };
  };

  it("asks only for the day, then fills repeat and length with common sense", () => {
    // 1. "I have volleyball at 6."
    const t1 = userTurn("I have volleyball at 6.", [wire({ type: "create_event", title: "Volleyball", evidence: "volleyball at 6", start_time: "18:00", area: "Sports" })], []);
    expect(t1.next.clarify?.field).toBe("date");
    expect(t1.next.clarify?.question).toBe("What day is volleyball?");
    expect(t1.next.drafts).toHaveLength(1);
    const d1 = t1.next.drafts[0];

    // 2. "Thursday." No "every Thursday or just this one?" and no "how long?": a sensible default, said on the card.
    const t2 = userTurn("Thursday.", [wire({ type: "create_event", draft_id: d1.id, evidence: "Thursday", date: date({ weekday: "th" }) })], t1.next.drafts);
    expect(t2.next.clarify).toBeNull();
    const ready = t2.assessments[0];
    if (ready.status !== "ready" || ready.spec.kind !== "event") throw new Error("expected event");
    expect(ready.spec).toMatchObject({
      title: "Volleyball",
      date: "2026-11-19",
      startTime: "18:00",
      endTime: "20:00",
      rrule: null,
      lifeAreaId: w.areas[1].id,
    });
    expect(ready.spec.assumed).toContain('Just this Thursday. Say "every week" to make it repeat.');
    expect(ready.spec.assumed).toContain("Set for 2 hours.");
  });

  it("a routine said as one ('every Thursday at 6') repeats, with no questions", () => {
    const t = userTurn("Volleyball every Thursday at 6, 2 hours", [
      wire({ type: "create_event", title: "Volleyball", evidence: "Volleyball every Thursday at 6, 2 hours", start_time: "18:00", duration_minutes: 120, recurrence: "weekly", days: ["th"] }),
    ], []);
    expect(t.next.clarify).toBeNull();
    const ready = t.assessments[0];
    if (ready.status !== "ready" || ready.spec.kind !== "event") throw new Error("expected event");
    expect(ready.spec).toMatchObject({ rrule: "FREQ=WEEKLY;BYDAY=TH", recurrenceText: "Every Thursday", endTime: "20:00" });
  });

  it("lets the user correct an earlier answer", () => {
    const t1 = userTurn("Volleyball at 6", [wire({ type: "create_event", title: "Volleyball", evidence: "Volleyball at 6", start_time: "18:00" })], []);
    const d = t1.next.drafts[0];
    const t2 = userTurn("actually it's at 7, every Thursday", [wire({ type: "create_event", draft_id: d.id, evidence: "at 7, every Thursday", start_time: "19:00", recurrence: "weekly", days: ["th"] })], t1.next.drafts);
    expect(t2.next.clarify).toBeNull();
    const ready = t2.assessments[0];
    if (ready.status !== "ready" || ready.spec.kind !== "event") throw new Error("expected event");
    expect(ready.spec).toMatchObject({ startTime: "19:00", rrule: "FREQ=WEEKLY;BYDAY=TH" });
  });

  it("stops asking about the same field after two tries", () => {
    let drafts: Draft[] = [];
    let first = userTurn("I have practice", [wire({ type: "create_event", title: "Practice", evidence: "practice" })], drafts);
    drafts = first.next.drafts;
    for (let i = 0; i < 2; i++) {
      first = userTurn("not sure", [wire({ type: "create_event", draft_id: drafts[0]?.id ?? null, evidence: "not sure" })], drafts);
      drafts = first.next.drafts;
    }
    expect(first.next.givenUp).toEqual(["Practice"]);
    expect(drafts).toHaveLength(0);
  });

  it("cancels a draft on 'never mind'", () => {
    const t1 = userTurn("I have practice", [wire({ type: "create_event", title: "Practice", evidence: "practice" })], []);
    const t2 = userTurn("never mind", [wire({ type: "cancel_draft", draft_id: t1.next.drafts[0].id, evidence: "never mind" })], t1.next.drafts);
    expect(t2.next.drafts).toHaveLength(0);
    expect(t2.next.clarify).toBeNull();
  });
});

describe("other intents", () => {
  it("school until 3 every weekday asks only for the start time", () => {
    const a = assessIntent(intent({ type: "create_event", title: "School", evidence: "school until 3 every weekday", end_time: "15:00", recurrence: "weekdays" }), world());
    expect(a.status).toBe("needs");
    if (a.status === "needs") expect(a.clarify.question).toBe("What time does school start?");
  });

  it("an exam on a calendar date is one-time and asks for the time", () => {
    const a = assessIntent(intent({ type: "create_event", title: "Chemistry exam", evidence: "chemistry exam next Friday", date: date({ weekday: "fr", week: "next" }) }), world());
    expect(a.status).toBe("needs");
    if (a.status === "needs") expect(a.clarify.field).toBe("time");
  });

  it("creates a task from conversation with a resolved due date", () => {
    const a = assessIntent(
      intent({ type: "create_task", title: "Lab report", evidence: "lab report due Friday", explicit: true, deadline: date({ weekday: "fr" }), priority: "high" }),
      world(),
    );
    expect(a.status).toBe("ready");
    if (a.status === "ready") expect(a.spec).toMatchObject({ kind: "task_create", title: "Lab report", dueDate: "2026-11-20", priority: "high" });
  });

  it("asks which task when the reference is unclear", () => {
    const w = world();
    w.refs.tasks.set("t1", task({ title: "Chemistry worksheet" }));
    w.refs.tasks.set("t2", task({ title: "Chemistry lab" }));
    const a = assessIntent(intent({ type: "complete_task", title: "chemistry", evidence: "finished chemistry" }), w);
    expect(a.status).toBe("needs");
    if (a.status === "needs") expect(a.clarify.choices).toEqual(["Chemistry worksheet", "Chemistry lab"]);
  });

  it("no study amount given: a sensible amount, said on the card, never a question", () => {
    const a = assessIntent(intent({ type: "plan_time", title: "Study for chemistry", evidence: "study for chemistry" }), world());
    if (a.status !== "ready" || a.spec.kind !== "plan_time") throw new Error("expected plan_time");
    expect(a.spec.amount).toEqual({ type: "total", minutes: 120 });
    expect(a.spec.assumed).toBe("About 2 hours in total.");
  });

  it("a count with no length: 45-minute sessions, said on the card", () => {
    const a = assessIntent(intent({ type: "plan_time", title: "Piano", evidence: "practice piano twice", amount_kind: "sessions", session_count: 2 }), world());
    if (a.status !== "ready" || a.spec.kind !== "plan_time") throw new Error("expected plan_time");
    expect(a.spec.amount).toEqual({ type: "sessions", count: 2, minutesEach: 45 });
    expect(a.spec.assumed).toBe("45 minutes each.");
  });

  it("creates a repeating task and can turn the repeat on later", () => {
    const created = assessIntent(
      intent({ type: "create_task", title: "Check School Assignments", evidence: "check school assignments every weekday", recurrence: "weekdays", explicit: true }),
      world(),
    );
    expect(created.status).toBe("ready");
    if (created.status === "ready") expect(created.spec).toMatchObject({ kind: "task_create", repeat: "weekdays", dueDate: TODAY });

    const existing = task({ title: "Check school assignments" });
    const w = world();
    w.refs.tasks.set("t1", existing);
    const turnedOn = assessIntent(
      intent({
        type: "update_task",
        evidence: "make check school assignments repeat every day",
        target_ref: "t1",
        target_name: "check school assignments",
        recurrence: "daily",
        explicit: true,
      }),
      w,
    );
    expect(turnedOn.status).toBe("ready");
    if (turnedOn.status === "ready") expect(turnedOn.spec).toMatchObject({ kind: "task_update", patch: { repeat: "daily" } });

    w.refs.tasks.set("t1", { ...existing, repeat: "daily" });
    const stopped = assessIntent(
      intent({ type: "update_task", evidence: "stop repeating check school assignments", target_ref: "t1", target_name: "check school assignments", recurrence: "once" }),
      w,
    );
    expect(stopped.status).toBe("ready");
    if (stopped.status === "ready") expect(stopped.spec).toMatchObject({ kind: "task_update", patch: { repeat: null } });
  });

  it("an email asks for the address, then for what it should say", () => {
    const missingAddress = assessIntent(
      intent({ type: "send_email", title: "Late to practice", evidence: "email my coach that I'll be late", email_body: "I'll be late to practice today." }),
      world(),
    );
    expect(missingAddress.status).toBe("needs");
    if (missingAddress.status === "needs") expect(missingAddress.clarify).toMatchObject({ field: "recipient", question: "What's their email address?" });

    const missingBody = assessIntent(
      intent({ type: "send_email", title: "Late to practice", evidence: "email coach@school.edu", email_to: "coach@school.edu" }),
      world(),
    );
    expect(missingBody.status).toBe("needs");
    if (missingBody.status === "needs") expect(missingBody.clarify.field).toBe("message");
  });

  it("a complete email is a draft, not a sent message", () => {
    const a = assessIntent(
      intent({
        type: "send_email",
        title: "Late to practice",
        evidence: "email coach@school.edu that I'll be late to practice",
        email_to: "Coach <coach@school.edu>",
        email_body: "Hi,\n\nI'll be late to practice today.",
        explicit: true,
      }),
      world(),
    );
    expect(a.status).toBe("ready");
    if (a.status === "ready") {
      expect(a.spec).toEqual({
        kind: "send_email",
        to: "coach@school.edu",
        subject: "Late to practice",
        body: "Hi,\n\nI'll be late to practice today.",
      });
    }
  });

  it("a weekly automation asks for a missing day, then a booked-event automation is ready", () => {
    const missingDay = assessIntent(
      intent({
        type: "save_template",
        title: "Science Bowl Reminder",
        evidence: "email the team every week",
        template_kind: "recurring",
        email_to: "team@school.edu",
        email_body: "Practice tonight.",
      }),
      world(),
    );
    expect(missingDay.status).toBe("needs");
    if (missingDay.status === "needs") expect(missingDay.clarify.field).toBe("days");

    const ready = assessIntent(
      intent({
        type: "save_template",
        title: "Print Materials",
        evidence: "when tutoring is booked email the office",
        template_kind: "conditional",
        template_match: "tutoring",
        email_to: "office@school.edu",
        email_body: "Please print for {event_title}.",
      }),
      world(),
    );
    expect(ready.status).toBe("ready");
    if (ready.status === "ready") expect(ready.spec).toMatchObject({ kind: "template_save", templateType: "conditional_trigger", payload: { match: "tutoring" } });
  });

  it("habits: 'exercise twice a week'", () => {
    const a = assessIntent(intent({ type: "create_habit", title: "Exercise", evidence: "exercising twice a week", cadence: "weekly", times_per_week: 2 }), world());
    expect(a.status).toBe("ready");
    if (a.status === "ready") expect(a.spec).toMatchObject({ kind: "habit_create", cadence: { type: "weekly", timesPerWeek: 2 } });
  });
});
