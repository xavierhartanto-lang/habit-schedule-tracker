import { describe, expect, it } from "vitest";

import { buildSystemPrompt } from "@/lib/ai/prompts";
import { COMMON_SENSE, formatBells, impliesNextWeek, oneOffByNature, typicalEventMinutes, typicalWorkMinutes } from "../common-sense";
import { PLANNER_SYSTEM_PROMPT, buildPlannerUserPrompt } from "../planner-prompt";
import { AREAS, TODAY, TZ, emptyRefs } from "./fixtures";

/**
 * Judgment: Whitespace infers what a sensible assistant would, instead of
 * asking. xavi (2026-12-10): told finals run Tuesday through Friday next week,
 * it asked "Is the Tuesday 7th-period final every Tuesday, or just next Tuesday?".
 */

describe("one-time by nature", () => {
  it.each([
    "7th Period Final",
    "Chemistry Final",
    "AP Biology Exam",
    "SAT",
    "SAT Practice Test",
    "Math Test",
    "Basketball Game",
    "Swim Meet",
    "Debate Tournament",
    "Piano Recital",
    "Dentist Appointment",
    "College Interview",
    "Field Trip",
    "Homecoming",
    "Science Fair",
  ])("%s happens once", (title) => expect(oneOffByNature(title)).toBe(true));

  it.each(["Piano Lesson", "Basketball Practice", "DECA", "Robotics Club", "Math Tutoring", "Final Exam Prep", "Test Review Session", "Coding Class"])(
    "%s may repeat",
    (title) => expect(oneOffByNature(title)).toBe(false),
  );
});

describe("typical lengths instead of 'how long does it last?'", () => {
  it("knows exams, standardized tests, games and lessons", () => {
    expect(typicalEventMinutes("Chemistry Final").minutes).toBe(120);
    expect(typicalEventMinutes("SAT").minutes).toBe(180);
    expect(typicalEventMinutes("AP Biology Exam").minutes).toBe(180);
    expect(typicalEventMinutes("Basketball Game").minutes).toBe(120);
    expect(typicalEventMinutes("Volleyball").minutes).toBe(120);
    expect(typicalEventMinutes("Guitar Lesson").minutes).toBe(60);
    expect(typicalEventMinutes("Something Else").minutes).toBe(60);
  });

  it("knows how much work things usually take", () => {
    expect(typicalWorkMinutes("Study for Chemistry Final").minutes).toBe(240);
    expect(typicalWorkMinutes("History Essay").minutes).toBe(180);
    expect(typicalWorkMinutes("Spanish Homework").minutes).toBe(60);
  });
});

describe("a week phrase covers the whole message", () => {
  const msg = "Finals run Tuesday through Friday next week, one or two periods a day. Tuesday 7th period, Wednesday 1st and 2nd.";
  it("carries 'next week' to days named later", () => {
    expect(impliesNextWeek(msg, "Tuesday 7th period")).toBe(true);
    expect(impliesNextWeek(msg, "Wednesday 1st and 2nd")).toBe(true);
  });
  it("doesn't when the message names another week or day", () => {
    expect(impliesNextWeek("Piano this Tuesday, and finals next week", "Piano this Tuesday")).toBe(false);
    expect(impliesNextWeek("Finals next week. Practice tomorrow", "Practice tomorrow")).toBe(false);
    expect(impliesNextWeek("DECA Tuesday", "DECA Tuesday")).toBe(false);
  });
});

describe("the bell schedule reaches the planner", () => {
  const bells = formatBells({
    rotation: "same",
    source: "manual",
    sourceUrls: [],
    dayTypes: [
      {
        id: "regular",
        label: "Regular",
        days: ["mo", "tu", "we", "th", "fr"],
        periods: [
          { label: "Period 1", start: "08:00", end: "08:50", kind: "class" },
          { label: "Lunch", start: "11:50", end: "12:30", kind: "lunch" },
          { label: "Period 7", start: "14:05", end: "14:55", kind: "class" },
        ],
      },
    ],
  });

  it("lists every period with its times", () => {
    expect(bells).toContain("Regular (");
    expect(bells).toContain("Period 1 08:00-08:50");
    expect(bells).toContain("Period 7 14:05-14:55");
    expect(formatBells(null)).toBe("Not set up.");
  });

  it("is in the planner's user prompt", () => {
    const prompt = buildPlannerUserPrompt({
      todayKey: TODAY,
      weekday: "Wednesday",
      timeZone: TZ,
      areas: AREAS,
      refs: emptyRefs(),
      actions: [],
      recentHistory: [],
      newUserText: "Finals next week",
      bells,
    });
    expect(prompt).toContain("<school_bells>\nRegular");
  });
});

describe("both models get the same common sense", () => {
  it("planner system prompt", () => {
    expect(PLANNER_SYSTEM_PROMPT).toContain(COMMON_SENSE);
    expect(PLANNER_SYSTEM_PROMPT).toContain("never ask whether these repeat");
    expect(PLANNER_SYSTEM_PROMPT).toContain("assumption:");
  });

  it("assistant reply system prompt, not onboarding", () => {
    const ctx = {
      profile: { displayName: null, gradeLevel: null, school: null, timezone: TZ },
      today: { date: TODAY, weekday: "Wednesday" },
      facts: [],
      personalizationEnabled: true,
    } as unknown as Parameters<typeof buildSystemPrompt>[1];
    const [assistant] = buildSystemPrompt("assistant", ctx, { actions: null });
    expect(assistant).toContain(COMMON_SENSE);
    expect(assistant).toContain("Don't defer a call you can make now.");
    const [onboarding] = buildSystemPrompt("onboarding", ctx);
    expect(onboarding).not.toContain(COMMON_SENSE);
  });
});
