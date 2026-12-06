import { afterEach, describe, expect, it } from "vitest";
import { localizeApiError } from "@/lib/apiErrors";
import { availableGroups, searchSettings, type SettingsRequirement } from "@/lib/settingsRegistry";
import { setTestLocale } from "@/test/intl";

describe("public demo (DEMO_MODE)", () => {
  afterEach(() => setTestLocale("en"));

  it("says what the demo refused or limited, in the language shown", () => {
    expect(localizeApiError({ code: "DEMO_MODE", message: "Not available in the demo" })).toBe("Not available in the demo");
    setTestLocale("sv");
    expect(localizeApiError({ code: "DEMO_MODE", message: "x" })).toBe("Finns inte i demon");
    expect(localizeApiError({ code: "DEMO_LIMIT", message: "x" })).toBe("Demons gräns är nådd. Försök igen senare.");
  });

  it("hides the sign-in, security and notification tabs", () => {
    const demo = (r: SettingsRequirement) => r !== "notDemo" && r !== "pgp" && r !== "admin";
    const tabs = availableGroups(demo).flatMap((g) => g.tabs.map((t) => t.id));
    expect(tabs).not.toContain("signin");
    expect(tabs).not.toContain("security");
    expect(tabs).not.toContain("notifications");
    expect(tabs).toContain("filters");
    expect(availableGroups(() => true).flatMap((g) => g.tabs.map((t) => t.id))).toContain("security");
    expect(searchSettings("passkey", demo)).toEqual([]);
    // Archiving a folder as tags is refused in the demo; the tag list is not.
    expect(searchSettings("archive tags", demo).map((e) => e.key)).not.toContain("archiveAsTags");
    expect(searchSettings("archive tags").map((e) => e.key)).toContain("archiveAsTags");
  });
});
