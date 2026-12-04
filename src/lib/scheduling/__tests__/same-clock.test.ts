import { describe, expect, it } from "vitest";
import { sameClock } from "../zoned";

describe("sameClock", () => {
  const at = new Date("2026-12-04T02:41:00Z"); // 6:41 PM in California

  it("treats aliases of the same zone as the same", () => {
    expect(sameClock("America/Los_Angeles", "America/Los_Angeles", at)).toBe(true);
    expect(sameClock("America/Los_Angeles", "America/Tijuana", at)).toBe(true);
  });

  it("spots a phone and an account on different clocks", () => {
    expect(sameClock("Pacific/Auckland", "America/Los_Angeles", at)).toBe(false);
    expect(sameClock("America/New_York", "America/Los_Angeles", at)).toBe(false);
  });
});
