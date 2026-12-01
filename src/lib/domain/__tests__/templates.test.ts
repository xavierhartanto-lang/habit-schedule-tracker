import { describe, expect, it } from "vitest";

import { draftForTemplate, dueOccurrenceKey, eventMatches, fillTemplate, validateTemplate, type WeeklySchedule } from "../templates";

const TZ = "America/Los_Angeles";
const friday: WeeklySchedule = { kind: "weekly", weekday: "fr", time: "18:00" };

function due(at: string) {
  return dueOccurrenceKey(friday, new Date(at), TZ);
}

describe("weekly automation schedule", () => {
  it("is due on Friday once 6pm has passed, and stays due through the next week", () => {
    // Friday 6:30pm Pacific, and Sunday noon.
    expect(due("2026-11-21T02:30:00Z")).toBe("2026-11-20");
    expect(due("2026-11-22T20:00:00Z")).toBe("2026-11-20");
  });

  it("waits on Friday until the chosen time", () => {
    expect(due("2026-11-21T01:00:00Z")).toBeNull();
  });
});

describe("event triggers", () => {
  it("matches the watched words and never matches a blank watch", () => {
    expect(eventMatches("tutoring", "Math Tutoring")).toBe(true);
    expect(eventMatches("Science Bowl", "science bowl practice")).toBe(true);
    expect(eventMatches("chess", "Science Bowl")).toBe(false);
    expect(eventMatches("", "Anything")).toBe(false);
    expect(eventMatches(null, "Anything")).toBe(false);
  });
});

describe("template drafts", () => {
  it("fills known facts and leaves unknown placeholders for the user to edit", () => {
    expect(fillTemplate("Hi {student_name}, grade {grade}", { student_name: "Renata", grade: null })).toBe("Hi Renata, grade {grade}");
  });

  it("rejects a weekly email with no day, and an event email that watches nothing", () => {
    expect(
      validateTemplate({
        title: "Science Bowl",
        templateType: "recurring_automation",
        schedule: { kind: "event" },
        payload: { to: "team@school.edu", subject: "Science Bowl", body: "Practice tonight.", match: null },
      }).ok,
    ).toBe(false);
    expect(
      validateTemplate({
        title: "Print materials",
        templateType: "conditional_trigger",
        schedule: { kind: "event" },
        payload: { to: "office@school.edu", subject: "Print", body: "Please print for {event_title}.", match: "  " },
      }).ok,
    ).toBe(false);
  });

  it("builds a draft from a valid template without inventing a missing grade", () => {
    const template = validateTemplate({
      title: "Print materials",
      templateType: "conditional_trigger",
      schedule: { kind: "event" },
      payload: { to: "office@school.edu", subject: "{event_title}", body: "{student_name} is in grade {grade}.", match: "tutoring" },
    });
    expect(template.ok).toBe(true);
    if (!template.ok) return;
    expect(draftForTemplate(template.value, { event_title: "Math Tutoring", student_name: "Renata", grade: null })).toEqual({
      to: "office@school.edu",
      subject: "Math Tutoring",
      body: "Renata is in grade {grade}.",
    });
  });
});

describe("email template placeholders", () => {
  it("fills any custom placeholder and lists what is still blank", async () => {
    const { fillTemplate: fill, unfilledVariables, templateVariables } = await import("../templates");
    expect(fill("Room {room}, {materials}", { room: "12" })).toBe("Room 12, {materials}");
    expect(templateVariables("{a} {b}", "{a} {c_d}")).toEqual(["a", "b", "c_d"]);
    expect(unfilledVariables({ subject: "Hi", body: "{grade} and {x}" })).toEqual(["grade", "x"]);
    expect(fill("{constructor} {toString}", {})).toBe("{constructor} {toString}");
  });

  it("reads Label: value notes, with aliases and bullets, and nothing else", async () => {
    const { extractNoteValues } = await import("../templates");
    const notes = "- Student: Maya\n• Grade level: 7\nPrint: worksheet 4, ruler\nRemember snacks";
    expect(extractNoteValues(notes, ["student_name", "grade", "materials", "teacher"])).toEqual({
      student_name: "Maya",
      grade: "7",
      materials: "worksheet 4, ruler",
    });
    expect(extractNoteValues("Name: Leo; Room: B2", ["student_name", "room"])).toEqual({ student_name: "Leo", room: "B2" });
    expect(extractNoteValues("Bus parent pickup at 4:30", ["student_name"])).toEqual({});
    expect(extractNoteValues(null, ["grade"])).toEqual({});
  });

  it("saves an email template with no schedule and an optional event match", async () => {
    const { validateTemplate: check } = await import("../templates");
    const ok = check({
      title: "Office print",
      templateType: "email_template",
      schedule: { kind: "event" },
      payload: { to: "office@school.edu", subject: "Print {materials}", body: "For {student_name}", match: " " },
    });
    expect(ok).toMatchObject({ ok: true, value: { schedule: { kind: "manual" }, payload: { match: null } } });
  });
});

describe("automations vs templates", () => {
  const weekly = (body: string) =>
    validateTemplate({
      title: "Weekly log",
      templateType: "recurring_automation",
      schedule: { kind: "weekly", weekday: "fr", time: "18:00" },
      payload: { to: "coach@school.edu", subject: "Log for {date}", body, match: null },
    });

  it("refuses a weekly automation that uses a placeholder nothing can fill", () => {
    const result = weekly("Please print {materials} for {student_name}.");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("{materials}");
  });

  it("accepts a weekly automation that only uses what it can fill", () => {
    expect(weekly("Hi, my log for {date} at {time}. {student_name}, grade {grade}.").ok).toBe(true);
  });

  it("lets an event automation and a template use note placeholders like {materials}", () => {
    const payload = { to: "office@school.edu", subject: "Print", body: "Print {materials} for {student_name}.", match: "tutoring" };
    expect(validateTemplate({ title: "On booking", templateType: "conditional_trigger", schedule: { kind: "event" }, payload }).ok).toBe(true);
    expect(validateTemplate({ title: "From chat", templateType: "email_template", schedule: { kind: "manual" }, payload }).ok).toBe(true);
  });
});

describe("recipients and placeholder safety", () => {
  it("accepts several addresses and rejects a typo instead of dropping it", async () => {
    const { cleanEmailList, validateOutgoingEmail } = await import("../email");
    expect(cleanEmailList("A@x.com, b@y.com; c@z.org\nd@w.io")).toBe("a@x.com, b@y.com, c@z.org, d@w.io");
    expect(cleanEmailList("Coach <coach@school.edu>, b@y.com")).toBe("coach@school.edu, b@y.com");
    expect(cleanEmailList("a@x.com, a@x.com")).toBe("a@x.com");
    expect(cleanEmailList("a@x.com, Vedaant.s")).toBeNull();
    expect(cleanEmailList("coach@school.edu.")).toBe("coach@school.edu");
    expect(cleanEmailList("coach@school.edu (my coach)")).toBe("coach@school.edu");
    expect(cleanEmailList("a@x.com and b@y.com")).toBe("a@x.com, b@y.com");
    expect(cleanEmailList("Smith, John <j@x.com>")).toBe("j@x.com");
    expect(cleanEmailList("a@x.com, bob@")).toBeNull();
    expect(cleanEmailList("just words")).toBeNull();
    expect(validateOutgoingEmail({ to: "a@x.com, b@y.com", subject: "Hi", body: "Hello" }).ok).toBe(true);
  });

  it("flags any leftover placeholder, in any case or spacing", async () => {
    const { hasPlaceholder, unfilledVariables } = await import("../templates");
    expect(hasPlaceholder({ subject: "Hi", body: "On {date}." })).toBe(true);
    expect(hasPlaceholder({ subject: "Hi", body: "On { Date }." })).toBe(true);
    expect(hasPlaceholder({ subject: "{Topics}", body: "ok" })).toBe(true);
    expect(hasPlaceholder({ subject: "Hi", body: "See you Sunday, Dec 7." })).toBe(false);
    expect(hasPlaceholder({ subject: "Hi", body: "See {see attached} and for (...) { return x }" })).toBe(false);
    expect(unfilledVariables({ subject: "{Topics}", body: "{date}" })).toEqual(["topics", "date"]);
  });

  it("matches templates to events by a similar name", async () => {
    const { titleSimilarity } = await import("../templates");
    expect(titleSimilarity("Science Bowl Meeting Reminder", "Science Bowl practice")).toBe(2);
    expect(titleSimilarity("Science Bowl Meeting Reminder", "Science class")).toBe(0);
    expect(titleSimilarity("Tutoring reminder", "Math Tutoring")).toBe(1);
  });

  it("won't save a template with a placeholder written with spaces", () => {
    const base = { title: "T", templateType: "email_template" as const, schedule: { kind: "manual" as const } };
    const bad = validateTemplate({ ...base, payload: { to: "a@x.com", subject: "Hi", body: "For {student name}.", match: null } });
    expect(bad).toEqual({ ok: false, error: "Write {student name} as {student_name}, with no spaces, so Whitespace can fill it." });
    expect(validateTemplate({ ...base, payload: { to: "a@x.com", subject: "Hi", body: "For {student_name}.", match: null } }).ok).toBe(true);
  });
});
