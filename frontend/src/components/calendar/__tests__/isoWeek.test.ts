import { describe, expect, it } from "vitest";
import { isoWeek } from "../calendarUtils";

describe("isoWeek", () => {
  it("numbers weeks as in Sweden (ISO 8601)", () => {
    expect(isoWeek(new Date(2026, 11, 7))).toBe(50); // Mon 7 Dec 2026
    expect(isoWeek(new Date(2026, 11, 13))).toBe(50); // Sun 13 Dec 2026
    expect(isoWeek(new Date(2027, 0, 1))).toBe(53); // Fri 1 Jan 2027 belongs to 2026's last week
    expect(isoWeek(new Date(2027, 0, 4))).toBe(1);
  });
});
