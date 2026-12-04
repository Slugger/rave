import { describe, expect, it } from "vitest";
import { resolveWeekStart } from "../calendarUtils";

describe("resolveWeekStart", () => {
  it("keeps a chosen day", () => {
    expect(resolveWeekStart(0, "sv-SE")).toBe(0);
    expect(resolveWeekStart(1, "en-US")).toBe(1);
    expect(resolveWeekStart(6, "sv-SE")).toBe(6);
  });

  it("follows the language and region when automatic", () => {
    expect(resolveWeekStart(-1, "sv-SE")).toBe(1);
    expect(resolveWeekStart(-1, "en-GB")).toBe(1);
    expect(resolveWeekStart(-1, "en-US")).toBe(0);
    expect(resolveWeekStart(undefined, "sv-SE")).toBe(1);
  });
});
