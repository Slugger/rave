import { describe, expect, it } from "vitest";
import { parseMobileNavTabs } from "../useDisplayPreferences";

describe("parseMobileNavTabs", () => {
  it("shows Calendar next to Mail until the user chooses", () => {
    expect(parseMobileNavTabs(null)).toEqual(["calendar"]);
    expect(parseMobileNavTabs(undefined)).toEqual(["calendar"]);
  });

  it("keeps an explicit choice, also no tabs at all", () => {
    expect(parseMobileNavTabs("[]")).toEqual([]);
    expect(parseMobileNavTabs('["contacts"]')).toEqual(["contacts"]);
  });

  it("treats malformed input as no tabs", () => {
    expect(parseMobileNavTabs("{oops")).toEqual([]);
  });
});
