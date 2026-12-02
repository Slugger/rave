import { describe, expect, it } from "vitest";
import { formatIcsRange } from "../icsTime";

describe("formatIcsRange", () => {
  it("shows a local time range with its zone when it differs from ours", () => {
    const s = formatIcsRange("20261203T093000", "20261203T103000", "America/New_York", false);
    expect(s).toMatch(/09.30.*10.30/);
    expect(s).toContain("America/New_York");
  });

  it("shows all-day events as a date", () => {
    expect(formatIcsRange("20261224", "20261225", null, true)).toMatch(/2026/);
  });

  it("returns unknown formats unchanged", () => {
    expect(formatIcsRange("tomorrow", null, null, false)).toBe("tomorrow");
  });
});
