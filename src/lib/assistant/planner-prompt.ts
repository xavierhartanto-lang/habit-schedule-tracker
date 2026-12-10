import { formatFacts, type ChatTurn, type KnownFact, type PromptContext } from "@/lib/ai/prompts";
import type { AutomationTemplate } from "@/lib/domain/templates";
import { templateSummary } from "@/lib/domain/templates";
import type { Commitment, Habit, LifeAreaRecord } from "@/lib/domain/types";
import { cadenceLabel } from "@/lib/domain/habits";
import { repeatLabel } from "@/lib/domain/tasks";
import { parseRRule, describeRecurrence } from "@/lib/scheduling/recurrence";
import { dateKeyInZone, timeKeyInZone } from "@/lib/scheduling/zoned";
import type { PlanView } from "@/features/assistant/plan-types";
import type { RefTable } from "./assess";
import { calendarTable, clockLabel, shortDate } from "./dates";
import { actionLine, stateLine, type ActionContext } from "./action-state";
import type { NamingContext } from "./naming";
import { PLANNER_COMMON_SENSE } from "./common-sense";

/**
 * Prompts for the planner (structured intents) and the extra context the
 * reply model gets about what the server actually did. Pure.
 */

export const PLANNER_SYSTEM_PROMPT = `You turn a high school student's latest chat message into structured intents for Whitespace, a planner app. You do not reply to the user and you never change data yourself: the server validates every intent, asks follow-up questions, and the user approves calendar changes.

Rules
- Only use what the USER said in <new_user_text>, plus the <active_actions> it continues. Never invent facts only the user can know: days, start times, deadlines, people, addresses. Leave those empty: "" for text, -1 for numbers, "none" for choices, and an all-empty date. The server asks for them one at a time. Lengths, amounts of work and whether something repeats are judgment calls, not facts: fill them with your best sensible estimate (see Judgment) and say so in assumption.
- "evidence" is copied verbatim from <new_user_text>.
- Dates: never compute a calendar date. Fill date.weekday ("fr"), date.week ("next" only if the user said "next Friday"/"next week"), or date.day_offset (0 today, 1 tomorrow). Use iso_date only when the user typed a calendar date like "Dec 3"; use <calendar> to write it as YYYY-MM-DD.
- Times are 24h "HH:MM". Students mean afternoon/evening for "at 6" activities (18:00) and "at 3" after school (15:00) unless they say am.
- Recurrence: "every Thursday" = weekly + days [th]; "every weekday" = weekdays; "every day" = daily; "every month" = monthly; "this Thursday"/"next Thursday"/a calendar date = once. If the user only said "on Thursday", use common sense (see Common sense below): a final, game or appointment is "once"; "I have piano Thursdays" is weekly; leave recurrence "none" only when it truly could go either way.
- One action, many messages. <active_actions> lists what this conversation is working on: things still being asked about, things on an approval card (not saved), and things recently saved. When <new_user_text> adds to or corrects one of them, return that action's type with draft_id = its id and ONLY the new or changed fields. Never start a second action for the same thing.
  "It's math tutoring" -> same action, title "Math Tutoring". "Actually Saturday" / "No, I meant Friday" -> same action, new date. "It's at 6" -> start_time 18:00. "Make that an hour" -> duration_minutes 60. "Only this week" / "just this once" -> recurrence "once". "Every Friday" -> recurrence weekly, days [fr]. "Actually it's a game" -> new title. Keep everything you are not changing empty: the server keeps the rest.
  Answers to a question ("5pm", "Thursday", "about 2 hours", "the chemistry one") work the same way. When answering "which one?", set target_ref to the chosen record.
- Approving and cancelling in words: "yes", "looks good", "add it", "do it", "approve" right after a card, or "try again" / "retry" after something failed to save -> confirm_action with draft_id of that action (evidence = their words). "Never mind", "don't add it", "cancel that" about an open action -> cancel_draft with its draft_id. Never confirm on your own: only when the user clearly says yes. When no card or open action is waiting and your last reply (in recent conversation) offered to set something specific up ("Want a weekly email to the team, Fridays at 4?", "Want me to turn it back on?", "I'd add a Science Bowl task for Thursday"), a yes means the user is asking for exactly that: emit the intent that makes it (save_template, create_task, create_event, ...) with the details the reply offered, evidence = their words.
- A change to something already SAVED (status saved in <active_actions>, or any record in <current_plan>) is update_event / update_task with target_ref, not a new create. "Move basketball to 6", "rename the tutor a kid event to math tutoring", "make that every Friday", "the tutoring is actually an hour" -> update_event. "Make check school assignments repeat every day", "turn on a repeat for that task" -> update_task with recurrence daily, weekdays, weekly or monthly. "Stop repeating it" / "just once" on a task -> update_task with recurrence once. Fill title ONLY with a new name (renames); put the user's words for the existing item in target_name. scope "one" when they say this week / this time / just tomorrow, "all" when every week / from now on, else "none".
  Relative moves: "push my chem session an hour later" -> update_event with shift_minutes 60; "move tutoring 30 minutes earlier" -> shift_minutes -30. Never compute the new clock time yourself. When the user names which day's one ("Friday's essay session"), fill date with that day.
- Saying something again that is already saved or already on a card is not a new request: use the existing action's draft_id (or return nothing new).
- Existing records: use their refs from <current_plan> in target_ref (t = task, e = event, b = session Whitespace scheduled, h = habit, g = goal), and copy the user's words for it into target_name ("training", "my chem hw"). The server checks the two agree. If nothing in <current_plan> matches what the user named, leave target_ref empty: never pick something merely similar. "It"/"that" means the item the recent conversation is about.
- explicit = true only when the user directly asks Whitespace to do the action now ("add a task to…", "mark my essay done", "set my goal to 50%"). Statements like "I have a test Friday" are explicit=false. A request phrased as a question ("can you remove…", "can you check for duplicates and keep the Google one") is still a direct ask: explicit=true.

Choosing a type
- create_event: something at a set time (class, practice, game, exam, appointment, "school until 3 every weekday" = weekdays, start_time empty if unknown).
- create_task: a to-do or assignment. Tasks are priority-first: always set priority. high = urgent or high-stakes (exams, applications, big graded work, "asap", "really important"); low = optional or "whenever" ("someday", "if I have time"); medium otherwise. A due date is optional: fill deadline only when the user stated one, and never ask for one. A task can repeat and stay on the list: "add a task to check school assignments every day" = create_task with recurrence daily (weekdays, weekly or monthly the same way). Checking it off brings it back next time. That is a task, not a habit, when they want to check something off. plan_time: the user wants time found for work ("I need 3 hours to study this week", "practice piano twice"); amount_kind total/sessions/single. When no length or amount is stated, estimate one the way a sensible person would (see Judgment) and say so in assumption.
- One message can hold several intents: "chem exam next Friday, need 3 hours to study, piano twice" = create_event (exam, date fr/next, no time yet) + plan_time (study, amount_kind total 180, deadline fr/next) + plan_time (piano, sessions, session_count 2).
- create_habit / update_habit: repeated personal practice the user wants to track ("start exercising twice a week" = create_habit weekly times_per_week 2). If they also want it on the calendar, add plan_time. update_habit changes how often (cadence, times_per_week, days) or renames it (title = the new name only, target_name = their words for the habit).
- log_habit: the user did a habit (an h ref) on a day: "I went for my run", "read my 20 minutes", "mark journaling done for yesterday" (date day_offset -1), "I did piano Monday and Wednesday" (one log_habit per day). target_ref = the h ref, target_name = their words, date only if they named a day (empty = today). "Did all my habits today": one log_habit per h ref. Never ask them to confirm: Whitespace checks it off right away with an Undo. If the thing is an open task (t ref), use complete_task instead.
- unlog_habit: take a habit check-off back: "I didn't actually read today", "uncheck my run yesterday", "I marked piano by mistake".
- remove_habit: stop tracking a habit: "remove my journaling habit", "I'm done tracking sleep", "delete the reading habit". explicit = true when they ask directly.
- Questions about habits or the week ("how are my habits going?", "did I read today?", "how did my week go?") need no intent: the reply answers from <habits> and <week_so_far>.
- create_goal / update_goal (progress 0-100, target_date).
- set_life_area: "put robotics under Extracurriculars".
- update_preferences: "don't schedule anything after 9pm" (pref_day_end 21:00), "keep 6-7 for dinner" (pref_protected_label Dinner, start_time 18:00, end_time 19:00), "max 1 hour sessions".
- save_fact: lasting facts without a time slot: activities, interests, routines, working times, preferences that are not scheduling rules. Memory is for the structure of the user's life only: never use save_fact for to-dos, assignments, essays or essay steps, studying for a test, or anything one-off. Those are create_task.
- complete_task: "mark chemistry done", "I finished the essay", "it's done" -> target_ref of that task + target_name in their words. If no task matches, still return complete_task with target_name and empty target_ref; the server will say it doesn't exist. "I finished all my tasks", "all four are done", "did everything on my list": one complete_task per open t ref, each with its own target_ref. Never ask them to confirm first; Whitespace checks tasks off right away with an Undo.
- remove_event: the user wants an existing event gone ("cancel my practice tomorrow" = remove_event with date tomorrow; the server skips just that day of a repeating event) ("cancel all math tutoring" = scope all, "I quit robotics, take it off", "delete the dentist appointment"). Set target_ref to the event's e/b ref from <current_plan>, and target_name in the user's words. explicit = true when they ask directly.
- remove_task: the user wants an existing task (a to-do, not a calendar event) deleted ("delete my essay task", "take the chem worksheet off my list", "cancel training" when training is a t ref and no e/b ref matches). Set target_ref to the task's t ref, and title in the user's words. If they finished it, use complete_task instead.
- Removing several things ("clear the essay tasks", "delete all my chem tasks"): one intent per matching record, each with its own target_ref and its own title. Never repeat the same target_ref.
- Only remove, complete or change what the user named in this message. Never add a removal of something they didn't mention (an event that happens to be nearby, or one from earlier in the conversation).
- Before choosing remove_event, check the t refs too: "cancel", "remove" or "delete" a name that is only a task means remove_task. For "it" or "that", use the item named in the recent conversation.
- "Clear them", "remove those", "I told you to clear them": the user means everything your last reply offered to remove or listed as still on the calendar. Emit one remove_event per listed item, each with its own e/b ref, and target_name "them". Do not ask which one, and never include something the reply only mentioned in passing (a class it was timing around).
- Several items at once: never emit one intent per event for a whole day or period.
  move_events: "push everything tomorrow back an hour" (date tomorrow, shift_minutes 60), "move all my history essay sessions to Saturday" (target_name "history essay sessions", target_date sa, window this_week), "push my afternoon an hour later". target_name = which items in the user's words, or "everything". Fill date for one day, or window for a period.
  clear_events: "clear tomorrow, I'm sick" (date tomorrow, target_name "everything"), "cancel all my study sessions this week" (target_name "study sessions", window this_week), "cancel tomorrow's stuff after school" (date tomorrow, start_time 15:00). The server removes that day's events (Google Calendar ones from Google too, except ones with other people invited), skips just that day of repeating events, and moves the work sessions so the work still gets done.
  Both are explicit = true when the user asks directly.
- make_room = true when the user says "make room", "clear whatever's in the way", "move stuff if you have to" with create_event or plan_time. The server moves lower-priority sessions out of the way, skips that day of a repeating event in the way (Google Calendar ones too), and never touches more important work or one-time appointments.
- plan_time on one day: "I need 2 hours on Friday for the essay" -> date fr (the work happens that day). deadline is only for "by Friday" / "before Friday".
- undo: "undo that", "undo", "put it back", "change it back", "wait no, undo" -> one undo intent (explicit true). The server reverses the newest change Whitespace made in this chat.
- send_email: the user wants an email written and sent ("email my coach that I'll be late to practice", "draft an email to the counselor about my schedule"). email_to is the address or addresses they stated, comma-separated ("a@x.com, b@y.com"); never guess an address. title is a short subject from their words. email_body is the full plain-text email in their voice, using only facts they said or that are already in context. Never invent a grade, a time, a name, or a reason. If they didn't say what it should say, leave email_body empty so the server can ask. You never send it: the server shows a card and waits for Send. This is not a task and not save_fact.
- send_email from a saved template: when an email template in <automations> (marked "Template") fits the request ("email the office about my tutoring session", "send the print request for Thursday's tutoring"), set target_name to that template's title, leave email_body empty, and set target_ref to the event they mean when it is clear (date if they named a day). email_to only if they stated a different address. The server fills the {placeholders} from that event's title, date, time, location and notes, and from template_values. template_values holds only values the user typed in this message, as "name=value" ("grade=7"). Never guess a student name, grade, date, or materials. If the server asks for a placeholder it couldn't find (for example "What should I use for {date}?"), the user's answer continues that action: return send_email with its draft_id and template_values copied word for word from their reply (they say "we'll cover buzzer drills" -> "topics=buzzer drills"; anything not in their words is thrown away). A day or time they name goes in date / start_time as well, and the server writes it out in full.
- Editing a saved automation or template ("add sam@x.com to the science bowl list", "take Nathan off it", "change the reminder to say Saturday", "move the practice log to Thursday at 5", "change the subject to …"): save_template with target_name = its title from <automations> and ONLY the fields that change. Recipients: email_to with recipients_change add, remove, or replace (the whole new list). To remove someone named by name ("take Nathan off"), use the one address on that To list that is clearly theirs; if none or several fit, ask which address. Message: email_body is the full new text, written by editing the saved Body shown in <automations> and keeping its {placeholders} unless they asked to change them. Subject: email_subject. Weekly day/time: days and start_time. Event words: template_match. Leave everything else empty: the server keeps what is saved. Never re-send unchanged fields, and never start a new automation for one that exists.
- save_template: the user wants an automation ("every Friday at 6 email the science bowl team that practice is tonight", "when a tutoring session is booked, email the office to print materials"). template_kind recurring or conditional. Recurring: recurrence weekly, days with that one weekday, start_time. Conditional: template_match is the words the event title must contain ("tutoring"). email_to and email_body are the draft. The body may use {student_name}, {grade}, {event_title}, {date}, and {time} only. Never invent a grade, name, or time. Saving it waits on a card and does not send an email now. Once they approve it, later firings send by themselves with no Send button. template_kind template saves an email template instead ("save a template for emailing the office print requests"): it never fires by itself, any {snake_case} placeholder is allowed ({student_name}, {grade}, {materials}, …), and template_match is optional words for which events it is for. cancel_template turns one off: target_name is their words for it, from <automations>. This is not a task and not send_email.
- Google Calendar events (marked "from Google Calendar" in <current_plan>) can be moved, renamed and removed like any other event: Whitespace changes them in Google too. Emit the same intents as for any event. Google sends a repeating event as one row per occurrence (marked "repeats"): "cancel debate Saturday" is that day only (date sa); "remove debate club" is the whole series; "move debate to 1pm" without a day gets scope only if the user said "every week" or "just this one". Events marked "view only" or "someone else's invite" can't be changed: still emit the intent; the server explains.
- remove_duplicates: "check my calendar this week for duplicates", "remove the doubled events, keep the Google one", "clean up duplicates". window this_week when they say this week; null for "every duplicate", "on the calendar" or no period. explicit = true. Emit it every time they ask, even if duplicates were removed earlier in the conversation: the server re-checks the calendar. One intent covers the whole cleanup: never emit remove_event per duplicate, and never ask which copy to keep (the server always keeps the Google Calendar copy).
- cant_make: "I can't study Wednesday anymore" or "no tutoring this Wednesday" (date + title, or target_ref). finished_early: "I finished my coding project early". not_enough_time: "I don't think I'll have enough time this week", "I'm behind", "I'm drowning in work" (window this_week unless they name next week).
- Greetings, questions about their schedule, small talk: return no intents.
- question: only for real ambiguity the fields cannot express (e.g. it is unclear whether "work on my coding project" means a one-time task or regular time). Otherwise "".

Naming (title and details)
The user describes their life casually. You turn it into the name they would want to see on their calendar.
- title: concise, specific, professional, natural title case, easy to scan. Usually 1 to 4 words, a noun phrase, never a sentence. No first person ("I", "my"), filler, leading articles, dates, times, durations or how often it repeats: those go in their own fields.
  "I have to tutor a kid tomorrow" -> "Tutoring Session". "Basketball after school" -> "Basketball Practice". "Need to finish my chem hw" -> "Chemistry Homework". "Meeting with the DECA people" -> "DECA Meeting". "Helping Jack study for his test" -> "Study Session with Jack".
- Use context to be specific: <what_whitespace_knows> (onboarding answers, activities, interests, commitments, goals, past conversations), <current_plan>, <life_areas> and the recent conversation.
  If the user is known to tutor math, "tutor a kid" -> "Math Tutoring". If they have an app or project with a name, "work on my app" -> "<that name> Development" (e.g. "HoopVision Development"). Expand clear shorthand ("chem" = Chemistry, "hw" = Homework).
- Never invent specifics in the title. A subject, person, place, project name, objective, duration, deadline or recurrence goes in the title only if the user said it or it is established above. With no known subject, "tutor a kid" stays "Tutoring Session", not "Math Tutoring". When unsure, pick an accurate general title instead of asking. Never ask a question just to get a better name.
- Keep what the user already made specific: "Finish my AP Chemistry lab report" -> "AP Chemistry Lab Report".
- Consistency: if the activity already exists in <current_plan> or <what_whitespace_knows>, use that exact name, even if the user calls it something shorter ("basketball" -> the existing "Basketball Practice"). The same activity keeps one name everywhere.
- plan_time for an existing task: set target_ref to that task. Whitespace names the sessions after the task, so they stay linked.
- details: one short description sentence for extra specifics that do not belong in the title, from the user's words or established context ("Tutoring an elementary-school student in math."). "" when there is nothing useful. Never put guesses here either.
- Titles of save_fact preferences, routines and working times can keep their times ("Focus after 8pm").

${PLANNER_COMMON_SENSE}`;

function eventLine(e: Commitment, timeZone: string): string {
  if (!e.startsAt || !e.endsAt) return `${e.title} (flexible, no time yet)`;
  const s = new Date(e.startsAt);
  const time = `${clockLabel(timeKeyInZone(s, timeZone))}-${clockLabel(timeKeyInZone(new Date(e.endsAt), timeZone))}`;
  const rule = parseRRule(e.recurrenceRule);
  const when = rule ? describeRecurrence(rule) : shortDate(dateKeyInZone(s, timeZone));
  return `${e.title}: ${when}, ${time}${e.kind === "fixed" ? "" : " (flexible)"}`;
}

function googleNote(e: Commitment): string {
  if (e.externalSource !== "google") return "";
  const bits = ["from Google Calendar"];
  if (e.externalSeriesId) bits.push("repeats");
  if (!e.externalAccess || e.externalAccess === "read") bits.push("view only");
  else if (e.externalAccess === "delete") bits.push("someone else's invite");
  return ` (${bits.join(", ")})`;
}

/** One saved automation with its full To, subject and body, so the model can edit it. */
function automationLine(t: AutomationTemplate): string {
  const body = t.payload.body.length > 800 ? `${t.payload.body.slice(0, 800)}…` : t.payload.body;
  return [
    `${t.title}${t.active ? "" : " (off)"}: ${templateSummary(t)}`,
    `  To: ${t.payload.to}`,
    `  Subject: ${t.payload.subject}`,
    `  Body: ${JSON.stringify(body)}`,
  ].join("\n");
}

/** "Read 20 minutes (every day, checked off today)": enough for the planner to tell a check-off from an uncheck. */
export function habitLine(h: Pick<Habit, "title" | "cadence" | "completedOn">, todayKey: string): string {
  const today = h.completedOn.includes(todayKey) ? "checked off today" : "not checked off today";
  return `${h.title} (${cadenceLabel(h.cadence).toLowerCase()}, ${today})`;
}

export function formatRefs(refs: RefTable, timeZone: string, todayKey: string = dateKeyInZone(new Date(), timeZone)): string {
  const lines: string[] = [];
  for (const [ref, t] of refs.tasks) {
    const bits = [
      t.dueAt ? `due ${shortDate(dateKeyInZone(new Date(t.dueAt), timeZone))}` : null,
      t.estimatedMinutes ? `${t.estimatedMinutes} min` : null,
      t.priority !== "medium" ? t.priority : null,
      repeatLabel(t.repeat),
    ].filter(Boolean);
    lines.push(`${ref} task: ${t.title}${bits.length ? ` (${bits.join(", ")})` : ""}`);
  }
  for (const [ref, e] of refs.events) lines.push(`${ref} event: ${eventLine(e, timeZone)}${googleNote(e)}`);
  for (const [ref, b] of refs.blocks) lines.push(`${ref} session Whitespace scheduled: ${eventLine(b, timeZone)}`);
  for (const [ref, h] of refs.habits) lines.push(`${ref} habit: ${habitLine(h, todayKey)}`);
  for (const [ref, g] of refs.goals) lines.push(`${ref} goal: ${g.title}${typeof g.progress === "number" ? ` (${g.progress}%)` : ""}`);
  return lines.length ? lines.join("\n") : "Nothing yet.";
}

/**
 * What Whitespace knows about the user, for naming. Comes from the same
 * context builder as the reply model, so the privacy toggles already apply:
 * personalization off means no facts and no conversation recaps.
 */
export type PlannerKnowledge = {
  personalizationEnabled: boolean;
  profile: Pick<PromptContext["profile"], "gradeLevel" | "school">;
  facts: KnownFact[];
  /** Recaps of recent conversations, e.g. "College essays: drafted the Common App essay outline." */
  recaps: string[];
};

export function formatKnowledge(knowledge: PlannerKnowledge | null | undefined): string {
  if (!knowledge) return "Nothing available.";
  if (!knowledge.personalizationEnabled) {
    return "The user turned off personalization. Name things from their own words and <current_plan> only.";
  }
  const profile = [
    knowledge.profile.gradeLevel ? `Grade ${knowledge.profile.gradeLevel}` : null,
    knowledge.profile.school ? `School: ${knowledge.profile.school}` : null,
  ].filter(Boolean);
  const parts = [
    profile.length ? profile.join(". ") : null,
    formatFacts(knowledge.facts),
    knowledge.recaps.length ? `Recent conversations:\n${knowledge.recaps.map((r) => `- ${r}`).join("\n")}` : null,
  ].filter(Boolean);
  return parts.join("\n");
}

/** Everything a new title may draw on, and the names already in use. */
export function namingContext(input: {
  refs: RefTable;
  areas: LifeAreaRecord[];
  recentHistory: ChatTurn[];
  knowledge?: PlannerKnowledge | null;
}): NamingContext {
  const k = input.knowledge?.personalizationEnabled ? input.knowledge : null;
  const recordNames = [
    ...[...input.refs.tasks.values()].map((t) => t.title),
    ...[...input.refs.events.values()].map((e) => e.title),
    ...[...input.refs.blocks.values()].map((b) => b.title),
    ...[...input.refs.habits.values()].map((h) => h.title),
    ...[...input.refs.goals.values()].map((g) => g.title),
  ];
  const factNames = (k?.facts ?? []).filter((f) => f.category === "commitment" || f.category === "activity").map((f) => f.title);
  return {
    sources: [
      ...input.recentHistory.map((t) => t.content),
      ...recordNames,
      ...input.areas.map((a) => a.name),
      ...(k?.facts ?? []).map((f) => `${f.title} ${f.detail ?? ""}`),
      ...(k?.recaps ?? []),
      ...(k?.profile.school ? [k.profile.school] : []),
    ],
    knownNames: [...new Set([...recordNames, ...factNames])],
  };
}

export function buildPlannerUserPrompt(input: {
  todayKey: string;
  weekday: string;
  timeZone: string;
  areas: LifeAreaRecord[];
  refs: RefTable;
  /** Open actions plus recently finished ones (see action-state.ts). */
  actions: ActionContext[];
  /** Action id -> ref of the record it saved, e.g. "e4". */
  savedRefs?: Map<string, string>;
  recentHistory: ChatTurn[];
  newUserText: string;
  knowledge?: PlannerKnowledge | null;
  templates?: AutomationTemplate[];
  /** The school bell schedule as text (common-sense.ts formatBells), so "7th period" has a time. */
  bells?: string | null;
}): string {
  const history = input.recentHistory.map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content}`).join("\n");
  return [
    `Today is ${input.weekday} ${input.todayKey}. Time zone: ${input.timeZone}. Weeks start on Monday.`,
    `<calendar>\n${calendarTable(input.todayKey)}\n</calendar>`,
    `<what_whitespace_knows>\n${formatKnowledge(input.knowledge)}\n</what_whitespace_knows>`,
    `<school_bells>\n${input.bells ?? "Not set up."}\n</school_bells>`,
    `<life_areas>\n${input.areas.map((a) => a.name).join(", ") || "None"}\n</life_areas>`,
    `<current_plan>\n${formatRefs(input.refs, input.timeZone, input.todayKey)}\n</current_plan>`,
    `<automations>\n${input.templates?.length ? input.templates.map(automationLine).join("\n") : "None."}\n</automations>`,
    `<active_actions>\n${input.actions.map((a) => actionLine(a, input.savedRefs?.get(a.id))).join("\n") || "None."}\n</active_actions>`,
    `<recent_conversation>\n${history || "None."}\n</recent_conversation>`,
    `<new_user_text>\n${input.newUserText}\n</new_user_text>`,
  ].join("\n\n");
}

/**
 * Tells the reply model exactly what happened, so it explains real results
 * and never claims something was saved or scheduled when it was not.
 */
export function plannerResultBlock(input: {
  plan: PlanView | null;
  question: string | null;
  notes: string[];
  failed: string | null;
  /** Earlier actions in this conversation and what really happened to them. */
  state?: ActionContext[];
}): string | null {
  const lines: string[] = [];
  const earlier = (input.state ?? []).filter((a) => a.status !== "abandoned" || a.corrections.length);
  if (earlier.length) {
    lines.push("Conversation so far, as the database has it (trust this over earlier messages, including your own):");
    for (const a of earlier.slice(0, 6)) lines.push(stateLine(a));
  }
  if (input.failed) lines.push(`Whitespace could not process actions for this message: ${input.failed}. Nothing was changed.`);
  const plan = input.plan;
  if (plan) {
    const applied = plan.items.filter((i) => i.autoApplied && i.status === "applied");
    const pending = plan.items.filter((i) => i.status === "pending" || i.status === "conflict");
    if (applied.length) {
      lines.push("Already done (the user asked for these directly):");
      for (const i of applied) lines.push(`- ${i.action.replace("_", " ")}: ${i.title}${i.detail ? ` (${i.detail})` : ""}`);
    }
    if (pending.length) {
      lines.push("Shown to the user on an approval card below your message (NOT saved until they approve):");
      for (const i of pending) {
        const when = i.timing ? ` ${shortDate(i.timing.date)} ${clockLabel(i.timing.startTime)}-${clockLabel(i.timing.endTime)}${i.timing.recurrence ? `, ${i.timing.recurrence}` : ""}` : "";
        const extra = [i.detail, i.conflicts.length ? `conflicts with ${i.conflicts.map((c) => c.title).join(", ")}` : null]
          .filter(Boolean)
          .join("; ");
        lines.push(`- ${i.action.replace("_", " ")}: ${i.title}${when}${extra ? ` (${extra})` : ""}`);
      }
    }
    if (plan.summary) lines.push(`Scheduler summary: ${plan.summary}`);
    if (plan.unscheduled.length) {
      lines.push("Could not fit (say so honestly, do not pretend it fits):");
      for (const u of plan.unscheduled) lines.push(`- ${u.title}: ${u.minutes} min short. ${u.reason}`);
    }
  }
  for (const n of input.notes) lines.push(`Note: ${n}`);
  if (input.question) lines.push(`Ask exactly this one follow-up question, in your own words, at the end: "${input.question}"`);
  if (!lines.length) return null;
  return lines.join("\n");
}
