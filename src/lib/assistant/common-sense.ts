import type { BellSchedule } from "@/lib/domain/school-schedule";
import { formatDays, sortPeriods } from "@/lib/domain/school-schedule";
import type { Intent } from "./intents";

/**
 * Common sense: what a sharp human assistant already knows about a high
 * schooler's life, so Whitespace infers the obvious instead of asking.
 *
 * Two layers, on purpose:
 *   1. COMMON_SENSE (prompt text): shared by the planner and the reply model,
 *      so both reason from the same world knowledge.
 *   2. Pure helpers (oneOffByNature, typicalEventMinutes, ...): the server's
 *      backstop when the model still leaves a field empty. A sensible default
 *      plus a short "what I assumed" note beats a question; Undo and the
 *      card make a wrong guess cheap.
 *
 * Rule of thumb: ask only when a wrong guess would be costly AND there is no
 * sensible default (a time nobody mentioned, an email address). Pure module.
 */

export const COMMON_SENSE = `Common sense
Before asking anything, check: would a sharp assistant who knows this student's life need to ask? If a sensible person would infer the answer, infer it, act, and say what you assumed in a few words so they can correct it. Undo and the card make a wrong guess cheap. An obvious question makes Whitespace feel dumb. Ask only when a wrong guess would be costly and there is no sensible default (a start time nobody mentioned, an email address).

How a high schooler's year works:
- One-time by nature (never ask whether these repeat): exams, finals, finals week, midterms, tests, quizzes, AP/IB exams, SAT/ACT/PSAT, games, matches, meets, tournaments, competitions, recitals, concerts, performances, auditions, showcases, fairs, appointments (doctor, dentist, orthodontist), interviews, college visits and tours, deadlines and due dates, field trips, trips, parties, birthdays, dances (prom, homecoming), graduation, orientation, parent-teacher conferences, banquets, ceremonies.
- Regular by nature: classes, lessons, practices, rehearsals, clubs and club meetings, tutoring, jobs and shifts, standing meetings. Said as a routine ("piano on Tuesdays", "I have DECA every Tuesday", "robotics meets Fridays") they repeat weekly. Tied to one moment ("piano this Tuesday", "an extra practice Saturday", "a makeup lesson") they happen once.
- A week phrase covers every day in the same message: "Finals run Tuesday through Friday next week" means next week's Tuesday, Wednesday, Thursday and Friday. "Tuesday through Friday" is every day in between.
- Finals, exam weeks, school breaks, holidays, trips and sick days are temporary. Changes they cause apply to those days only, never to the whole series.
- Periods ("7th period", "periods 2 and 3") are times from <school_bells> when it's there. "After school" starts at the last bell, "before school" ends at the first bell, "lunch" is the lunch period.
- "At 6" for a practice, game or lesson is 6pm. "Tonight" is evening. "This weekend" is Saturday and Sunday. "Tomorrow morning" is before school on a school day.
- Typical lengths when nobody said: a class period from <school_bells>, an exam or final about 2 hours, a standardized test (SAT, ACT, AP) about 3 hours, a game or meet about 2 hours, a practice or rehearsal about 2 hours, a lesson, tutoring session, meeting or appointment about 1 hour.
- A test or exam coming up means study time before it. A deadline means the work happens before it.
- Heavy weeks (finals, AP season, a competition) mean lighter extracurriculars, protected sleep and buffer. A big exam outranks a club meeting. A one-time event outranks a weekly routine on the same day. School and things with other people (games, lessons, team meetings) are harder to move than solo study.
- Everyday words mean the usual thing: "practice" is their usual practice, "the game" is their next game, "my essay" is the essay task they have.`;

/** Planner-only additions: how common sense shows up in the structured fields. */
export const PLANNER_COMMON_SENSE = `${COMMON_SENSE}

Applying it to intents
- Always decide recurrence for create_event when common sense can: "once" for anything one-time by nature or tied to one moment, "weekly" (with days) for a regular activity said as a routine. Leave it "none" only when it truly could go either way.
- Put the week phrase on every intent it covers: "Finals Tuesday through Friday next week, 7th period Tuesday, 1st and 2nd Wednesday..." = one create_event per final, each with its own weekday, week "next" and recurrence "once".
- Fill start_time and end_time from <school_bells> when the user names periods. Several periods in a row = first period's start to last period's end.
- assumption: when you filled something the user didn't say (a time from the bell schedule, "once" because it's a final, next week from earlier in the message), write it in a few plain words ("Times from your 7th period bell."). Empty when nothing was assumed.
- scope "one" when the change is caused by something temporary (finals, a trip, a game, being sick, a holiday): "move robotics to Thursday because of finals" = scope one.
- question: almost never. Not for anything common sense answers.`;

/** Reply-only additions: how common sense shows up in the words. */
export const REPLY_COMMON_SENSE = `${COMMON_SENSE}

Applying it to replies
- Never ask whether a one-time thing (a final, a game, an appointment) repeats, and never ask anything <whitespace_actions> already settled.
- Don't defer a call you can make now. If finals week collides with DECA and piano, say what you'd trim and why in one line ("I'd skip DECA Tuesday. Your final matters more."), instead of "we'll look at it later".
- When <whitespace_actions> lists something Whitespace assumed, mention it in a few words so they can correct it ("Used your 7th period times.").`;

const ONE_OFF =
  /\b(?:final|finals|exam|exams|midterm|midterms|test|tests|quiz|quizzes|ap\s+\w+\s+exam|sat|act|psat|ib\s+exam|game|match|meet|tournament|competition|regionals?|sectionals?|states|nationals|championship|recital|concert|performance|audition|showcase|fair|appointment|doctor|dentist|orthodontist|checkup|interview|college\s+visit|campus\s+tour|tour|deadline|field\s+trip|trip|party|birthday|wedding|funeral|prom|homecoming|formal|dance|graduation|orientation|conference|banquet|ceremony|open\s+house|retreat|presentation|defense|signing|physical)\b/i;

/** True for events that happen once by their nature: exams, games, appointments, trips. */
export function oneOffByNature(title: string | null | undefined): boolean {
  if (!title) return false;
  // "Exam Prep", "Test Review Session", "Game Film", "Soccer Practice" are work or routine, not a one-time event.
  // "SAT Practice Test" is still a test.
  if (/\b(?:prep|review|study|studying|club|class|lesson|tutoring|film)\b|\bpractice\b(?!\s+(?:test|exam|sat|act))/i.test(title)) return false;
  return ONE_OFF.test(title);
}

const SPORTS =
  /\b(?:basketball|volleyball|soccer|football|tennis|swim|swimming|baseball|softball|lacrosse|hockey|track|cross country|wrestling|golf|water polo|rowing|crew|fencing|gymnastics|cheer|dance team)\b/;

/** A sensible length for an event nobody gave a length for, with the words to tell the user. */
export function typicalEventMinutes(title: string): { minutes: number; label: string } {
  const t = title.toLowerCase();
  if (/\b(?:sat|act|psat)\b|\bap\b.*\bexam\b|\bib\b.*\bexam\b/.test(t)) return { minutes: 180, label: "3 hours" };
  if (/\b(?:final|finals|exam|midterm)\b/.test(t)) return { minutes: 120, label: "2 hours" };
  if (/\b(?:game|match|meet|tournament|competition|practice|rehearsal|recital|concert|performance)\b/.test(t)) return { minutes: 120, label: "2 hours" };
  if (SPORTS.test(t)) return { minutes: 120, label: "2 hours" };
  if (/\b(?:test|quiz)\b/.test(t)) return { minutes: 60, label: "an hour" };
  return { minutes: 60, label: "an hour" };
}

/** A sensible amount of work time for plan_time when nobody said how much. */
export function typicalWorkMinutes(title: string): { minutes: number; label: string } {
  const t = title.toLowerCase();
  if (/\b(?:final|finals|exam|midterm|sat|act|psat|ap)\b/.test(t)) return { minutes: 240, label: "4 hours" };
  if (/\b(?:test|essay|project|paper|lab report|presentation|application)\b/.test(t)) return { minutes: 180, label: "3 hours" };
  if (/\b(?:quiz|worksheet|homework|hw|reading)\b/.test(t)) return { minutes: 60, label: "an hour" };
  return { minutes: 120, label: "2 hours" };
}

/** Default length of one session when the user gave a count but no length. */
export const DEFAULT_SESSION_MINUTES = 45;

/**
 * "Finals run Tuesday through Friday next week. Tuesday 7th period...":
 * "next week" was said once but covers every day in that message. True when
 * the sentence holding this evidence, or the message's opening sentence that
 * sets the week, says "next week" and the evidence names no other week.
 */
export function impliesNextWeek(userText: string, evidence: string): boolean {
  const text = userText.toLowerCase();
  const ev = evidence.toLowerCase().trim();
  if (/\bthis\s+(?:week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\btomorrow\b|\btoday\b|\btonight\b/.test(ev)) return false;
  if (/\bnext\s+week\b/.test(ev)) return true;
  if (!/\bnext\s+week\b/.test(text)) return false;
  // Another week named elsewhere ("this Friday", "the week after"): too mixed to carry over.
  if (/\bthis\s+(?:week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\bweek after\b|\btomorrow\b/.test(text)) return false;
  return true;
}

/** <school_bells> for the planner: each day type with its periods and times. */
export function formatBells(schedule: BellSchedule | null | undefined): string {
  if (!schedule) return "Not set up.";
  return schedule.dayTypes
    .filter((d) => d.days.length)
    .map((d) => {
      const periods = sortPeriods(d.periods)
        .map((p) => `${p.label} ${p.start}-${p.end}`)
        .join("; ");
      return `${d.label} (${formatDays(d.days)}): ${periods}`;
    })
    .join("\n");
}

/**
 * "Finals run Tuesday through Friday next week. Tuesday 7th period, ...":
 * the week was said once but covers every day in the message. A weekday
 * the model left without a week gets "next" when the message says so.
 */
export function carryWeek(userText: string): (intent: Intent) => Intent {
  return (intent) => {
    const d = intent.date;
    if (!d || !d.weekday || d.week || d.isoDate || d.dayOffset !== null) return intent;
    if (intent.type !== "create_event" && intent.type !== "plan_time" && intent.type !== "cant_make") return intent;
    if (!impliesNextWeek(userText, intent.evidence)) return intent;
    return { ...intent, date: { ...d, week: "next" } };
  };
}
