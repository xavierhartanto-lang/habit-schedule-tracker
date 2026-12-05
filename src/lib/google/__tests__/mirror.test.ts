import { describe, expect, it } from "vitest";

import type { Commitment } from "@/lib/domain/types";
import { mapGoogleEvent, type GoogleEvent } from "../map";
import { MIRROR_MARK, desiredCopies, diffMirror, isMirrorable, mirrorEventId } from "../mirror";

const NOW = new Date("2026-12-07T16:00:00Z");
const WINDOW = { from: new Date("2026-12-06T00:00:00Z"), to: new Date("2026-12-20T00:00:00Z") };

function block(over: Partial<Commitment> = {}): Commitment {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    title: "Study for bio test",
    area: null,
    kind: "flexible",
    startsAt: "2026-12-08T01:00:00Z",
    endsAt: "2026-12-08T02:00:00Z",
    ...over,
  };
}

function asGoogle(copy: ReturnType<typeof desiredCopies>[number]): GoogleEvent {
  return {
    id: copy.id,
    status: "confirmed",
    summary: copy.body.summary,
    location: copy.body.location,
    start: copy.body.start,
    end: copy.body.end,
    extendedProperties: copy.body.extendedProperties,
  };
}

describe("mirror ids", () => {
  it("are stable and valid Google ids", () => {
    const a = mirrorEventId("x:2026-12-08");
    expect(a).toBe(mirrorEventId("x:2026-12-08"));
    expect(a).not.toBe(mirrorEventId("x:2026-12-09"));
    expect(a).toMatch(/^[a-v0-9]{5,1024}$/);
  });
});

describe("desiredCopies", () => {
  it("copies Whitespace blocks only, never imported Google events or missed sessions", () => {
    expect(isMirrorable(block())).toBe(true);
    expect(isMirrorable(block({ externalSource: "google" }))).toBe(false);
    expect(isMirrorable(block({ outcome: "missed" }))).toBe(false);
    expect(isMirrorable(block({ startsAt: null, endsAt: null }))).toBe(false);
  });

  it("expands repeating blocks into one copy per day, marked as Whitespace's", () => {
    const copies = desiredCopies(
      [block({ kind: "fixed", title: "Debate practice", recurrenceRule: "FREQ=WEEKLY;BYDAY=MO,WE", timezone: "America/Los_Angeles" })],
      WINDOW,
      "America/Los_Angeles",
    );
    expect(copies.length).toBe(4);
    for (const c of copies) {
      expect(c.body.extendedProperties.private[MIRROR_MARK]).toBe("1");
      expect(c.body.reminders.useDefault).toBe(false);
      expect(c.body.summary).toBe("Debate practice");
    }
    expect(new Set(copies.map((c) => c.id)).size).toBe(4);
  });

  it("writes all-day blocks as dates", () => {
    const [c] = desiredCopies(
      [block({ allDay: true, startsAt: "2026-12-10T08:00:00Z", endsAt: "2026-12-11T08:00:00Z", title: "Field trip" })],
      WINDOW,
      "America/Los_Angeles",
    );
    expect(c.body.start).toEqual({ date: "2026-12-10" });
    expect(c.body.end).toEqual({ date: "2026-12-11" });
  });
});

describe("diffMirror", () => {
  const copies = desiredCopies([block()], WINDOW, "America/Los_Angeles");

  it("adds what Google lacks", () => {
    expect(diffMirror(copies, [])).toEqual({ insert: copies, patch: [], remove: [] });
  });

  it("does nothing when Google already matches", () => {
    expect(diffMirror(copies, copies.map(asGoogle))).toEqual({ insert: [], patch: [], remove: [] });
  });

  it("treats the same time in another offset as unchanged", () => {
    const g = asGoogle(copies[0]);
    g.start = { dateTime: "2026-12-07T17:00:00-08:00" };
    g.end = { dateTime: "2026-12-07T18:00:00-08:00" };
    expect(diffMirror(copies, [g]).patch).toEqual([]);
  });

  it("updates a moved or renamed block", () => {
    const moved = desiredCopies([block({ startsAt: "2026-12-08T03:00:00Z", endsAt: "2026-12-08T04:00:00Z" })], WINDOW, "America/Los_Angeles");
    const renamed = desiredCopies([block({ title: "Bio review" })], WINDOW, "America/Los_Angeles");
    expect(diffMirror(moved, copies.map(asGoogle)).patch).toHaveLength(1);
    expect(diffMirror(renamed, copies.map(asGoogle)).patch).toHaveLength(1);
  });

  it("removes copies of deleted blocks but never touches the user's own events", () => {
    const own: GoogleEvent = { id: "abc123", summary: "Dentist", start: { dateTime: NOW.toISOString() }, end: { dateTime: NOW.toISOString() } };
    expect(diffMirror([], [...copies.map(asGoogle), own])).toEqual({ insert: [], patch: [], remove: [copies[0].id] });
  });
});

describe("import skips Whitespace's copies", () => {
  it("returns null for a marked event", () => {
    const g = asGoogle(desiredCopies([block()], WINDOW, "UTC")[0]);
    expect(mapGoogleEvent(g, { userTimeZone: "UTC" })).toBeNull();
    expect(mapGoogleEvent({ ...g, extendedProperties: undefined }, { userTimeZone: "UTC" })).not.toBeNull();
  });
});
