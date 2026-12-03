import { describe, expect, it } from "vitest";
import { toLocalInput } from "../calendarUtils";

describe("toLocalInput", () => {
  it("shows UTC times in local time", () => {
    const utc = "2026-12-03T13:00:00Z";
    const d = new Date(utc);
    const pad = (n: number) => String(n).padStart(2, "0");
    expect(toLocalInput(utc)).toBe(`2026-12-03T${pad(d.getHours())}:${pad(d.getMinutes())}`);
  });

  it("keeps local times as they are", () => {
    expect(toLocalInput("2026-12-03T14:00:00")).toBe("2026-12-03T14:00");
  });
});
