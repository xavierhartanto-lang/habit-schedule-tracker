import { describe, expect, it } from "vitest";

import type { AutomationTemplate } from "@/lib/domain/templates";
import { assessIntent, type World } from "../assess";
import { buildPlan, type BuildInput } from "../build-plan";
import { NOW, PREFS, emptyRefs, intent, uuid, weekCalendar, world } from "./fixtures";

/** Editing a saved automation or template from chat: only what was mentioned changes, and it waits for approval. */

const TEAM: AutomationTemplate = {
  id: uuid(),
  title: "Science Bowl Meeting Reminder",
  templateType: "email_template",
  schedule: { kind: "manual" },
  active: true,
  payload: {
    to: "vivek@x.com, amar@x.com, nathan@icloud.com",
    subject: "Science Bowl Meeting Reminder",
    body: "Practice is this Sunday on {date}. We will go over {topics}.",
    match: null,
  },
};

const WEEKLY: AutomationTemplate = {
  id: uuid(),
  title: "Practice log",
  templateType: "recurring_automation",
  schedule: { kind: "weekly", weekday: "fr", time: "18:00" },
  active: true,
  payload: { to: "coach@school.edu", subject: "Practice log", body: "Log for {date}.", match: null },
};

const w = (): World => ({ ...world(emptyRefs()), templates: [TEAM, WEEKLY] });

const edit = (overrides: Partial<Parameters<typeof intent>[0]> = {}) =>
  intent({ type: "save_template", evidence: "edit the science bowl template", target_name: "science bowl", ...overrides });

function ready(i: ReturnType<typeof edit>) {
  const a = assessIntent(i, w());
  if (a.status !== "ready" || a.spec.kind !== "template_save") throw new Error(`not ready: ${JSON.stringify(a)}`);
  return a.spec;
}

describe("editing automations and templates from chat", () => {
  it("adds a recipient and keeps everything else", () => {
    const spec = ready(edit({ email_to: "sam@x.com", recipients_change: "add" }));
    expect(spec.id).toBe(TEAM.id);
    expect(spec.payload.to).toBe("vivek@x.com, amar@x.com, nathan@icloud.com, sam@x.com");
    expect(spec.payload.body).toBe(TEAM.payload.body);
    expect(spec.title).toBe(TEAM.title);
    expect(spec.changes).toEqual(["recipients"]);
  });

  it("removes a recipient, and asks when that address isn't on the list or would leave nobody", () => {
    expect(ready(edit({ email_to: "nathan@icloud.com", recipients_change: "remove" })).payload.to).toBe("vivek@x.com, amar@x.com");
    expect(assessIntent(edit({ email_to: "nobody@x.com", recipients_change: "remove" }), w()).status).toBe("needs");
    const all = edit({ email_to: "vivek@x.com, amar@x.com, nathan@icloud.com", recipients_change: "remove" });
    expect(assessIntent(all, w()).status).toBe("needs");
  });

  it("replaces the message or subject only", () => {
    const spec = ready(edit({ email_body: "Practice is this Saturday on {date}.", email_subject: "Practice moved" }));
    expect(spec.payload.body).toBe("Practice is this Saturday on {date}.");
    expect(spec.payload.subject).toBe("Practice moved");
    expect(spec.payload.to).toBe(TEAM.payload.to);
    expect(spec.changes).toEqual(["subject", "message"]);
  });

  it("moves a weekly automation's day and time without re-asking for the rest", () => {
    const a = assessIntent(intent({ type: "save_template", evidence: "move the practice log to thursday at 5", target_name: "practice log", days: ["th"], start_time: "17:00" }), w());
    if (a.status !== "ready" || a.spec.kind !== "template_save") throw new Error("not ready");
    expect(a.spec.schedule).toEqual({ kind: "weekly", weekday: "th", time: "17:00" });
    expect(a.spec.payload).toEqual(WEEKLY.payload);
  });

  it("treats the saved name as an edit, not a duplicate, and asks when nothing would change", () => {
    const spec = ready(intent({ type: "save_template", evidence: "add sam", title: "Science Bowl Meeting Reminder", email_to: "sam@x.com", recipients_change: "add" }));
    expect(spec.id).toBe(TEAM.id);
    expect(assessIntent(edit(), w()).status).toBe("needs");
  });

  it("shows the change on a card that waits for approval", () => {
    const spec = ready(edit({ email_to: "sam@x.com", recipients_change: "add" }));
    const input: BuildInput = {
      now: NOW.toISOString(),
      world: w(),
      preferences: PREFS,
      events: weekCalendar(),
      openTasks: [],
      busy: [],
      specs: [{ spec, explicit: true }],
      sourceMessageId: null,
    };
    const item = buildPlan(input).items[0];
    expect(item).toMatchObject({ action: "save_template", autoApply: false, targetId: TEAM.id });
    expect(item.display.detail).toContain("Changes recipients");
    expect(item.payload).toMatchObject({ templateId: TEAM.id });
  });
});
