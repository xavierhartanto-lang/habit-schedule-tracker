import { z } from "zod";

import { formatDateKey, isDateKey } from "@/lib/scheduling/zoned";

/**
 * Snap to plan: a photo (syllabus, flyer, whiteboard, schedule), a PDF, or
 * text shared from another app becomes a list of plans the user reviews.
 *
 * The model only reads what is there. Nothing here saves anything: the user
 * ticks the items they want, and the checked list goes to the assistant as
 * their own message, where every calendar change still waits for approval.
 * Pure, unit tested.
 */

export const MAX_CAPTURE_ITEMS = 20;
export const CAPTURE_TEXT_MAX = 6000;

/** Union-free on purpose (see intents.ts): every field required, "" when unknown. */
export const CaptureWireSchema = z.object({
  source: z.string().describe("What this is, 2-5 words, e.g. 'AP Bio syllabus', 'Robotics club flyer'."),
  items: z
    .array(
      z.object({
        kind: z.enum(["event", "task"]).describe("event = happens at a time (test, game, meeting). task = something to do or turn in."),
        title: z.string().describe("Short, specific, title case, e.g. 'Unit 4 Test', 'Lab Report Due'. No dates in the title."),
        date: z.string().describe("YYYY-MM-DD, or \"\" when no date is given."),
        start: z.string().describe("24-hour HH:MM start, or \"\" when no time is given."),
        end: z.string().describe("24-hour HH:MM end, or \"\"."),
        location: z.string().describe("Room or place, or \"\"."),
      }),
    )
    .describe(`Up to ${MAX_CAPTURE_ITEMS} items, in date order.`),
});
export type CaptureWire = z.infer<typeof CaptureWireSchema>;

export const CAPTURE_SYSTEM_PROMPT = `You read a photo, document or text that a high school student wants in their planner: a syllabus, flyer, schedule, whiteboard, assignment sheet or message.

List the things they need to show up for or do.
- Only what is actually written. Never invent dates, times, rooms or assignments.
- Resolve weekday names and relative dates ("next Friday", "12/9") against today's date. If the year is missing, pick the next upcoming one.
- Skip things that already happened, general course policies, grading breakdowns and contact details.
- Repeating items ("practice every Tuesday") are one item, with the first date.
- If the image has nothing to plan, return no items.`;

export type CaptureItem = {
  id: string;
  kind: "event" | "task";
  title: string;
  date: string | null;
  start: string | null;
  end: string | null;
  location: string | null;
};

export type CaptureResult = { source: string; items: CaptureItem[] };

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function clean(s: string, max: number): string {
  return s.replace(/\s+/g, " ").trim().slice(0, max);
}

/** Drops anything malformed: bad dates and times become "unknown", never guesses. */
export function validateCapture(wire: CaptureWire, todayKey: string): CaptureResult {
  const items: CaptureItem[] = [];
  for (const raw of wire.items) {
    const title = clean(raw.title, 120);
    if (!title) continue;
    const date = isDateKey(raw.date) ? raw.date : null;
    // Something that already happened isn't a plan.
    if (date && date < todayKey) continue;
    const start = TIME_RE.test(raw.start) ? raw.start : null;
    const end = start && TIME_RE.test(raw.end) && raw.end > start ? raw.end : null;
    items.push({
      id: `c${items.length}`,
      kind: raw.kind === "event" && date ? "event" : "task",
      title,
      date,
      start,
      end,
      location: clean(raw.location, 80) || null,
    });
    if (items.length >= MAX_CAPTURE_ITEMS) break;
  }
  return { source: clean(wire.source, 60) || "Your photo", items };
}

function time12(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h < 12 ? "AM" : "PM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${hour} ${suffix}` : `${hour}:${String(m).padStart(2, "0")} ${suffix}`;
}

/** "Fri, Dec 12 · 9 AM–10 AM" for the review list and the message. */
export function describeWhen(item: Pick<CaptureItem, "date" | "start" | "end">): string {
  if (!item.date) return "No date";
  const day = formatDateKey(item.date, { weekday: "short", month: "short", day: "numeric" }, "en-US");
  if (!item.start) return day;
  return `${day} · ${time12(item.start)}${item.end ? `–${time12(item.end)}` : ""}`;
}

/**
 * The user's message to the assistant, from the items they kept. Plain
 * words, so the existing planner handles it like anything they typed.
 */
export function captureMessage(source: string, items: readonly CaptureItem[]): string {
  const lines = items.map((i) => {
    const what = i.kind === "event" ? "Event" : "Task";
    const when = i.date ? (i.kind === "task" ? `due ${describeWhen(i)}` : describeWhen(i)) : "no date";
    const where = i.location ? ` at ${i.location}` : "";
    return `- ${what}: ${i.title}, ${when}${where}`;
  });
  return `Add these from my ${source.toLowerCase()}:\n${lines.join("\n")}`;
}
