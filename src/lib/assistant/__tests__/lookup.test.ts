import { describe, expect, it } from "vitest";

import { formatLookup, isLookupQuestion, searchAccount, searchTerms, type LookupRecord } from "../lookup";

const RECORDS: LookupRecord[] = [
  { kind: "automation", title: "Science Bowl Meeting Reminder", detail: "emails every Friday at 4 PM; to team@school.org; ON", text: "Reminder: practice Saturday {date}" },
  { kind: "email_template", title: "Tutoring Follow-up", detail: "saved email", text: "Hi {student_name}, great session on chemistry today" },
  { kind: "task", title: "Chemistry Lab Report", detail: "open, high priority" },
  { kind: "task", title: "Buy NHS Pin", detail: "done Dec 2" },
  { kind: "event", title: "Piano Lesson", detail: "repeats Tue, 5 PM-6 PM" },
  { kind: "event", title: "Debate Tournament", detail: "Sat, Dec 13, 8 AM-5 PM", text: "Bring the national honor society form" },
  { kind: "habit", title: "Read 20 Minutes", detail: "daily; done 4 of the last 7 days" },
  { kind: "goal", title: "Get Into Stanford", detail: "active" },
  { kind: "notification", title: "Morning brief reminder", detail: "ON at 7:30 AM", text: "phone notification reminder morning" },
];

const titles = (query: string) => searchAccount(RECORDS, query).hits.map((h) => h.title);

describe("searchAccount", () => {
  it("finds the Science Bowl automation from a casual question", () => {
    expect(titles("have I set a reminder for Science Bowl?")[0]).toBe("Science Bowl Meeting Reminder");
  });

  it("forgives typos, prefixes, joined words and acronyms", () => {
    expect(titles("did i set up the scince bowl thing")[0]).toBe("Science Bowl Meeting Reminder");
    expect(titles("sci bowl reminder")[0]).toBe("Science Bowl Meeting Reminder");
    expect(titles("scibowl")[0]).toBe("Science Bowl Meeting Reminder");
    expect(titles("SB reminder")[0]).toBe("Science Bowl Meeting Reminder");
    expect(titles("chem lab")[0]).toBe("Chemistry Lab Report");
  });

  it("searches inside email bodies and event notes, not just names", () => {
    expect(titles("do I have a template for student sessions")).toContain("Tutoring Follow-up");
    expect(titles("national honor society")).toContain("Debate Tournament");
  });

  it("never matches on the kind of activity alone", () => {
    expect(titles("guitar lesson")).not.toContain("Piano Lesson");
  });

  it("lists by kind when the question names no specific thing", () => {
    const result = searchAccount(RECORDS, "what automations do I have?");
    expect(result.terms).toEqual([]);
    expect(result.hits.map((h) => h.title)).toEqual(["Science Bowl Meeting Reminder"]);
  });

  it("reports what it checked, so 'not found' is honest", () => {
    const result = searchAccount(RECORDS, "have I set a reminder for robotics?");
    expect(result.hits).toEqual([]);
    const text = formatLookup(result, "have I set a reminder for robotics?");
    expect(text).toContain("No matches");
    expect(text).toContain("automation (1)");
    expect(text).toContain("task (2)");
  });

  it("keeps kind words as hints, not search words", () => {
    expect(searchTerms("have I set a reminder for Science Bowl?").terms.sort()).toEqual(["bowl", "reminder", "science"]);
    expect(searchTerms("any habits?").terms).toEqual([]);
  });
});

describe("isLookupQuestion", () => {
  it.each([
    "have I set a reminder for Science Bowl?",
    "Do I have anything for debate this week?",
    "what automations do I have",
    "Is there a template for tutoring?",
    "did I make a goal for SATs?",
  ])("treats %j as a pure question", (text) => {
    expect(isLookupQuestion(text)).toBe(true);
  });

  it.each([
    "set a reminder for Science Bowl",
    "Do I have time for a run tomorrow?",
    "did I finish my essay? mark it done",
    "Do I have tennis? Add it if not.",
    "can you move chem to Thursday",
    "yes",
    "is it ok to skip practice",
  ])("sends %j to the planner", (text) => {
    expect(isLookupQuestion(text)).toBe(false);
  });
});
