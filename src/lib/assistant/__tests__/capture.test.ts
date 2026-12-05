import { describe, expect, it } from "vitest";

import { captureMessage, describeWhen, validateCapture, type CaptureWire } from "../capture";

const item = (over: Partial<CaptureWire["items"][number]> = {}): CaptureWire["items"][number] => ({
  kind: "event",
  title: "Unit 4 Test",
  date: "2026-12-11",
  start: "09:00",
  end: "10:00",
  location: "Room 204",
  ...over,
});

describe("validateCapture", () => {
  it("keeps clean items", () => {
    const r = validateCapture({ source: "AP Bio syllabus", items: [item()] }, "2026-12-04");
    expect(r.source).toBe("AP Bio syllabus");
    expect(r.items).toEqual([
      { id: "c0", kind: "event", title: "Unit 4 Test", date: "2026-12-11", start: "09:00", end: "10:00", location: "Room 204" },
    ]);
  });

  it("drops past items and blank titles", () => {
    const r = validateCapture({ source: "x", items: [item({ date: "2026-11-30" }), item({ title: "  " }), item({ title: "Lab" })] }, "2026-12-04");
    expect(r.items.map((i) => i.title)).toEqual(["Lab"]);
  });

  it("never guesses: bad dates and times become unknown, and an undated event is a task", () => {
    const [a] = validateCapture({ source: "x", items: [item({ date: "next Friday", start: "9am", end: "10:00" })] }, "2026-12-04").items;
    expect(a).toMatchObject({ kind: "task", date: null, start: null, end: null });
  });

  it("drops an end time that isn't after the start", () => {
    const [a] = validateCapture({ source: "x", items: [item({ start: "15:00", end: "14:00" })] }, "2026-12-04").items;
    expect(a.end).toBeNull();
  });

  it("caps the list", () => {
    const many = Array.from({ length: 40 }, (_, i) => item({ title: `Item ${i}` }));
    expect(validateCapture({ source: "x", items: many }, "2026-12-04").items).toHaveLength(20);
  });
});

describe("captureMessage", () => {
  it("reads like the user typed it", () => {
    const { items } = validateCapture(
      {
        source: "Robotics Flyer",
        items: [item({ title: "Build Night", start: "18:30", end: "", location: "" }), item({ kind: "task", title: "Permission Slip", start: "", end: "", location: "" })],
      },
      "2026-12-04",
    );
    expect(captureMessage("Robotics Flyer", items)).toBe(
      "Add these from my robotics flyer:\n- Event: Build Night, Fri, Dec 11 · 6:30 PM\n- Task: Permission Slip, due Fri, Dec 11",
    );
  });

  it("describes undated items plainly", () => {
    expect(describeWhen({ date: null, start: null, end: null })).toBe("No date");
  });
});
