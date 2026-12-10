import { describe, expect, it } from "vitest";

import { interpretMessage } from "@/lib/ai/service";
import { assessIntent, type Assessment } from "../assess";
import { carryWeek, formatBells } from "../common-sense";
import { buildPlannerUserPrompt, namingContext } from "../planner-prompt";
import { AREAS, TODAY, TZ, emptyRefs, event, world } from "./fixtures";


/**
 * Live judgment eval: the REAL planner model on messages where a sensible
 * assistant needs no follow-up question. Costs a few cents per run, so it
 * only runs on request:
 *
 *   WHITESPACE_LIVE_EVAL=1 npx vitest run src/lib/assistant/__tests__/judgment.live.test.ts
 *
 * Needs ANTHROPIC_API_KEY (and the usual model env) in .env.local or the shell.
 * Add a case here whenever the assistant asks something obvious. The
 * "everyday" table is the breadth check: varied requests no rule names.
 * Today is Wednesday 2026-11-18 in Los Angeles; "next week" is Nov 23-29.
 */

const BELLS = formatBells({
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
        { label: "Period 2", start: "08:55", end: "09:45", kind: "class" },
        { label: "Period 3", start: "09:50", end: "10:40", kind: "class" },
        { label: "Period 4", start: "10:45", end: "11:35", kind: "class" },
        { label: "Lunch", start: "11:35", end: "12:15", kind: "lunch" },
        { label: "Period 5", start: "12:20", end: "13:10", kind: "class" },
        { label: "Period 6", start: "13:15", end: "14:05", kind: "class" },
        { label: "Period 7", start: "14:10", end: "15:00", kind: "class" },
      ],
    },
  ],
});

function liveWorld() {
  const refs = emptyRefs();
  refs.events.set("e1", event({ title: "School", date: "2026-09-01", start: "08:00", end: "15:00", recurrenceRule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" }));
  refs.events.set("e2", event({ title: "Robotics Leads Meeting", date: "2026-09-04", start: "15:30", end: "16:30", recurrenceRule: "FREQ=WEEKLY;BYDAY=FR" }));
  refs.events.set("e3", event({ title: "DECA", date: "2026-09-01", start: "15:30", end: "16:30", recurrenceRule: "FREQ=WEEKLY;BYDAY=TU" }));
  refs.events.set("e4", event({ title: "Piano Lesson", date: "2026-09-01", start: "17:30", end: "18:15", recurrenceRule: "FREQ=WEEKLY;BYDAY=TU" }));
  return world(refs);
}

async function run(text: string): Promise<{ question: string | null; results: Assessment[] }> {
  const w = liveWorld();
  const out = await interpretMessage({
    userMessage: text,
    drafts: [],
    naming: namingContext({ refs: w.refs, areas: AREAS, recentHistory: [] }),
    prompt: buildPlannerUserPrompt({ todayKey: TODAY, weekday: "Wednesday", timeZone: TZ, areas: AREAS, refs: w.refs, actions: [], recentHistory: [], newUserText: text, bells: BELLS }),
  });
  return { question: out.question, results: out.intents.map(carryWeek(text)).map((i) => assessIntent(i, w)) };
}

/** No obvious questions: none from the planner, none about repeat, length or scope. */
function expectNoObviousQuestion(r: { question: string | null; results: Assessment[] }) {
  expect(r.question).toBeNull();
  const asked = r.results.flatMap((a) => (a.status === "needs" ? [`${a.clarify.field}: ${a.clarify.question}`] : []));
  expect(asked.filter((q) => /^(recurrence|duration|scope|amount|date|time|deadline|other)/.test(q))).toEqual([]);
}

const events = (r: { results: Assessment[] }) =>
  r.results.flatMap((a) => (a.status === "ready" && a.spec.kind === "event" ? [a.spec] : []));

describe.skipIf(!process.env.WHITESPACE_LIVE_EVAL)("live judgment eval (real planner model)", { timeout: 120_000 }, () => {
  it("xavi's finals week: four one-time finals next week, times from the bells", async () => {
    const r = await run("Finals run Tuesday through Friday next week, one or two periods a day. Tuesday 7th period, Wednesday 1st and 2nd, Thursday 3rd, Friday 5th and 6th.");
    expectNoObviousQuestion(r);
    const finals = events(r);
    expect(finals.map((f) => f.date).sort()).toEqual(["2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"]);
    expect(finals.every((f) => f.rrule === null)).toBe(true);
    expect(finals.find((f) => f.date === "2026-11-24")?.startTime).toBe("14:10");
  });

  it("an appointment on a weekday happens once", async () => {
    const r = await run("I have a dentist appointment Thursday at 4");
    expectNoObviousQuestion(r);
    expect(events(r)[0]).toMatchObject({ date: "2026-11-19", startTime: "16:00", rrule: null });
  });

  it("a game happens once", async () => {
    const r = await run("Basketball game Friday at 7");
    expectNoObviousQuestion(r);
    expect(events(r)[0]).toMatchObject({ date: "2026-11-20", startTime: "19:00", rrule: null });
  });

  it("lessons said as a routine repeat weekly", async () => {
    const r = await run("I have guitar lessons on Thursdays at 5");
    expectNoObviousQuestion(r);
    expect(events(r)[0]?.rrule).toBe("FREQ=WEEKLY;BYDAY=TH");
  });

  it("a quiz in 2nd period uses the bell time", async () => {
    const r = await run("Spanish quiz tomorrow 2nd period");
    expectNoObviousQuestion(r);
    expect(events(r)[0]).toMatchObject({ date: "2026-11-19", startTime: "08:55", rrule: null });
  });

  it("after school means the last bell", async () => {
    const r = await run("Model UN meets every Monday after school");
    expectNoObviousQuestion(r);
    expect(events(r)[0]).toMatchObject({ startTime: "15:00", rrule: "FREQ=WEEKLY;BYDAY=MO" });
  });

  it("a change caused by finals is for that week only", async () => {
    const r = await run("Move the robotics leads meeting to Thursday next week because of finals");
    expectNoObviousQuestion(r);
    const update = r.results.find((a) => a.status === "ready" && a.spec.kind === "event_update");
    expect(update?.status === "ready" && update.spec.kind === "event_update" && update.spec.scope).toBe("one");
  });

  it("studying for a final needs no 'how much time?' question", async () => {
    const r = await run("I need to study for my chem final next Friday");
    expectNoObviousQuestion(r);
  });

  // Breadth: everyday requests no rule names. A sensible assistant needs no
  // follow-up for any of them (each has a day and time, or needs none).
  it.each([
    "Haircut Saturday at 1",
    "I'm volunteering at the food bank Sunday 9 to noon",
    "Babysitting the Parks' kids Friday night at 7",
    "Driving lesson tomorrow at 5",
    "Grandma's birthday dinner Sunday at 6",
    "Movie with Jake Saturday at 8",
    "Pick up my cap and gown Thursday after school",
    "Mock trial practice every Wednesday at 6",
    "I work at the boba shop Saturdays 12 to 5",
    "Orthodontist next Monday at 3:30",
    "Study group for APUSH Thursday at 7",
    "Remind me to call the counselor tomorrow",
    "Add a task to finish my Common App essay",
    "I need to practice my speech a few times before Friday",
    "Get groceries for mom tomorrow after school",
    "Robotics fundraiser bake sale Saturday at 10",
    "Gym before school on Monday, Wednesday and Friday",
    "Clean my room this weekend",
    "Physics lab report due Thursday",
    "Help my brother with his science project Sunday afternoon at 2",
  ])("everyday: '%s' needs no obvious question", async (text) => {
    const r = await run(text);
    expectNoObviousQuestion(r);
    expect(r.results.some((a) => a.status === "ready")).toBe(true);
  });
});
