import type { BellSchedule } from "@/lib/domain/school-schedule";
import { formatDays, sortPeriods } from "@/lib/domain/school-schedule";
import type { Intent } from "./intents";

/**
 * Judgment: Whitespace infers what a sensible person would, for ANY request,
 * instead of asking. xavi (2026-12-10): "it can't just be about finals or
 * games, it has to handle all types of everyday tasks."
 *
 * Two layers, on purpose:
 *   1. COMMON_SENSE (prompt text), shared by the planner and the reply model:
 *      a general reasoning procedure (what kind of thing is it, what do we
 *      already know, what does the rest of the message say, is a guess cheap
 *      to fix?) plus illustrations. The model applies it to any activity, and
 *      fills lengths, amounts and repeats with sensible estimates, saying what
 *      it assumed. Lists are examples, never the limit.
 *   2. Pure helpers (oneOffByNature, typicalEventMinutes, ...): the server's
 *      safety net for when the model still leaves a field empty. Their
 *      fallbacks are generic (an hour, once, with a note), so an activity no
 *      list mentions still never triggers a question.
 *
 * Ask only when a wrong guess would be costly or impossible (a start time
 * nobody mentioned, an email address, which of two real things). Pure module.
 */

export const COMMON_SENSE = `Judgment
You are a sharp human assistant who knows this student's life, not a form that needs every field filled. This applies to every request, whatever the activity: the lists below are examples of the reasoning, never the limit of it.

How to think about anything the user says:
1. What kind of thing is it? Name it to yourself (a one-time event, a regular activity, a piece of work, an errand, a social plan) and use what everyone knows about that kind of thing: how long it usually takes, whether it repeats, when in the day it happens, how much it matters. A haircut is about 30 minutes and happens once. Volunteering at the food bank is a few hours. A driving lesson is about an hour. Dinner with family is evening. Babysitting a neighbor is one evening unless they say it's regular.
2. What does Whitespace already know? Look in <current_plan>, <what_whitespace_knows>, <school_bells>, <recent_conversation> and <active_actions> first. The same activity's usual time and length, the week the user is talking about, the person or subject from earlier in the chat: use them.
3. What does the rest of the message say? A phrase said once covers the whole message ("next week", "after school", "for the robotics fundraiser"). Reasons set scope: a change caused by something temporary (an exam week, a trip, being sick, a holiday, a one-off event) applies to those days only.
4. Is it still unclear? Weigh a wrong guess against a question. If a wrong guess is cheap to fix (it shows on a card, has Undo, or is only a length or a repeat), make the sensible guess and say what you assumed in a few words. Ask only when a guess would be costly or impossible: a start time nobody mentioned and nothing suggests, an email address, which of two real things they mean, anything involving money or other people's plans, or deleting more than they named.
An obvious question makes Whitespace feel dumb. A sensible guess, said plainly, makes it feel like it knows them.

Things everyone knows about a high schooler's life (illustrations, not a complete list):
- Exams, finals, quizzes, standardized tests, games, meets, recitals, auditions, appointments, interviews, trips, parties and deadlines happen once (never ask whether these repeat). Classes, lessons, practices, rehearsals, clubs, tutoring, jobs and standing meetings usually repeat weekly when said as a routine ("piano on Tuesdays"), and happen once when tied to a moment ("an extra practice Saturday", "a makeup lesson").
- "Tuesday through Friday" is every day in between. "This weekend" is Saturday and Sunday. "Tonight" is evening. "At 6" for anything after school is 6pm. "After school" starts at the last bell, "before school" ends at the first, "lunch" is the lunch period, and periods are times from <school_bells>.
- Typical lengths: a class period from <school_bells>; an exam about 2 hours; the SAT, ACT or an AP exam about 3 hours; a game, meet, practice or rehearsal about 2 hours; a lesson, tutoring session, meeting, appointment or workout about 1 hour; an errand or quick call 15 to 30 minutes; a shift, volunteering or an event a few hours.
- Typical work: homework or a worksheet about an hour; a test, essay or project a few hours spread over days; a final or big exam more. Work happens before its deadline or test, not after.
- Heavy weeks (exams, AP season, competitions) mean lighter extracurriculars, protected sleep and buffer. A big exam outranks a club meeting. A one-time event outranks a weekly routine on the same day. School and things with other people are harder to move than solo work.
- Everyday words mean the usual thing: "practice" is their usual practice, "the game" is their next game, "my essay" is the essay task they have.`;

/** Planner-only additions: how judgment shows up in the structured fields. */
export const PLANNER_COMMON_SENSE = `${COMMON_SENSE}

Applying judgment to intents
- recurrence: always decide when judgment can: "once" for one-time things and anything tied to one moment, "weekly" (with days) for a regular activity said as a routine. "none" only when it truly could go either way.
- duration_minutes, amount_minutes, session_minutes: when the user didn't say, fill your best sensible estimate for that kind of thing and say so in assumption ("About 30 minutes."). Never leave a length empty just because it wasn't stated.
- start_time / end_time: from the user, from <school_bells> for periods and "after school", or from the same activity's usual time in <current_plan>. Never a pure guess.
- A week phrase goes on every intent it covers: "Finals Tuesday through Friday next week, 7th period Tuesday, 1st and 2nd Wednesday..." = one create_event per final, each with its own weekday, week "next" and recurrence "once".
- assumption: everything you filled in that the user didn't say, in a few plain words ("Times from your 7th period bell.", "About an hour, once."). Empty when nothing was assumed.
- scope "one" when the change is caused by something temporary: "move robotics to Thursday because of finals" = scope one.
- question: almost never. Only for what step 4 of Judgment says is worth asking.`;

/** Reply-only additions: how judgment shows up in the words. */
export const REPLY_COMMON_SENSE = `${COMMON_SENSE}

Applying judgment to replies
- Never ask anything a sensible person would infer, or anything <whitespace_actions> already settled.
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
