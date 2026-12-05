import { createHash } from "node:crypto";

import type { Commitment } from "@/lib/domain/types";
import { expandEvents } from "@/lib/scheduling/recurrence";
import { dateKeyInZone, isValidTimeZone } from "@/lib/scheduling/zoned";
import type { GoogleEvent } from "./map";

/**
 * Whitespace → Google "mirror": copies of the user's own Whitespace blocks
 * (study sessions, practices, plans they approved) in their main Google
 * Calendar, so Google's phone widgets and lock screen show them.
 *
 * Pure, so it is unit tested. Every copy carries a private marker, so:
 *  - the import never brings a copy back into Whitespace,
 *  - the mirror only ever changes or removes its own copies.
 * Copy ids are derived from the occurrence, so running twice (or in two tabs
 * at once) never makes duplicates.
 */

/** Private extended property on every copy. */
export const MIRROR_MARK = "whitespaceMirror";

/** Mirror from yesterday to three weeks ahead. Older copies are left as they were. */
export function mirrorWindow(now: Date): { from: Date; to: Date } {
  return { from: new Date(now.getTime() - 86_400_000), to: new Date(now.getTime() + 21 * 86_400_000) };
}

/** Most copies one run keeps in step with. */
export const MAX_MIRRORED = 400;

/** Google's "Blueberry", the closest to Whitespace's indigo. */
const MIRROR_COLOR_ID = "9";

export type MirrorBody = {
  summary: string;
  location?: string;
  description: string;
  start: { dateTime: string; timeZone: string } | { date: string };
  end: { dateTime: string; timeZone: string } | { date: string };
  colorId: string;
  transparency: "opaque";
  reminders: { useDefault: false; overrides: [] };
  extendedProperties: { private: Record<string, string> };
};

export type MirrorCopy = { id: string; key: string; body: MirrorBody };

export type MirrorDiff = {
  insert: MirrorCopy[];
  patch: MirrorCopy[];
  remove: string[];
};

export function isMirrorCopy(event: Pick<GoogleEvent, "extendedProperties">): boolean {
  return event.extendedProperties?.private?.[MIRROR_MARK] === "1";
}

/**
 * Google event ids allow only a-v and 0-9 (so no "w"), 5 to 1024 characters. A hash of the
 * occurrence key ("<row id>:<date>") gives the same id every run.
 */
export function mirrorEventId(key: string): string {
  return `pl${createHash("sha256").update(key).digest("hex").slice(0, 40)}`;
}

/** Rows that belong in Google: the user's own timed Whitespace blocks. */
export function isMirrorable(c: Commitment): boolean {
  return !c.externalSource && Boolean(c.startsAt && c.endsAt) && c.outcome !== "missed";
}

const DESCRIPTION = "Planned in Whitespace. Change it in Whitespace: edits made here are replaced on the next sync.";

/** The copies Google should have now. */
export function desiredCopies(
  commitments: readonly Commitment[],
  window: { from: Date; to: Date },
  userTimeZone: string,
): MirrorCopy[] {
  const tz = isValidTimeZone(userTimeZone) ? userTimeZone : "UTC";
  const occurrences = expandEvents(commitments.filter(isMirrorable), window.from, window.to, tz).slice(0, MAX_MIRRORED);
  return occurrences.map((o) => {
    const zone = isValidTimeZone(o.event.timezone) ? o.event.timezone : tz;
    const start = o.allDay ? { date: o.date } : { dateTime: o.start.toISOString(), timeZone: zone };
    const end = o.allDay ? { date: dateKeyInZone(o.end, zone) } : { dateTime: o.end.toISOString(), timeZone: zone };
    const location = o.event.location?.trim();
    const body: MirrorBody = {
      summary: o.event.title.slice(0, 200),
      ...(location ? { location: location.slice(0, 200) } : {}),
      description: DESCRIPTION,
      start,
      end,
      colorId: MIRROR_COLOR_ID,
      transparency: "opaque",
      // Whitespace already sends its own phone notifications. No double buzz.
      reminders: { useDefault: false, overrides: [] },
      extendedProperties: { private: { [MIRROR_MARK]: "1", wsKey: o.key } },
    };
    return { id: mirrorEventId(o.key), key: o.key, body };
  });
}

function instant(t: GoogleEvent["start"] | MirrorBody["start"] | undefined): string | null {
  if (!t) return null;
  if ("date" in t && t.date) return `d:${t.date}`;
  if ("dateTime" in t && t.dateTime) {
    const ms = Date.parse(t.dateTime);
    return Number.isFinite(ms) ? `t:${ms}` : null;
  }
  return null;
}

/** True when Google's copy no longer matches what Whitespace has. */
export function copyChanged(existing: GoogleEvent, want: MirrorBody): boolean {
  return (
    (existing.summary ?? "") !== want.summary ||
    (existing.location ?? "") !== (want.location ?? "") ||
    instant(existing.start) !== instant(want.start) ||
    instant(existing.end) !== instant(want.end) ||
    existing.status === "cancelled"
  );
}

/**
 * What to change in Google. `existing` must be the copies Google has in the
 * same window (anything without the marker is ignored, never touched).
 */
export function diffMirror(desired: readonly MirrorCopy[], existing: readonly GoogleEvent[]): MirrorDiff {
  const have = new Map<string, GoogleEvent>();
  for (const e of existing) if (e.id && isMirrorCopy(e)) have.set(e.id, e);
  const want = new Set(desired.map((d) => d.id));

  const insert: MirrorCopy[] = [];
  const patch: MirrorCopy[] = [];
  for (const d of desired) {
    const e = have.get(d.id);
    if (!e) insert.push(d);
    else if (copyChanged(e, d.body)) patch.push(d);
  }
  const remove = [...have.keys()].filter((id) => !want.has(id));
  return { insert, patch, remove };
}
