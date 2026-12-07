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

  it("lists the sign-in, security and notification tabs (they explain themselves there)", () => {
    const demo = (r: SettingsRequirement) => r !== "pgp" && r !== "admin" && r !== "fetch_accounts";
    const tabs = availableGroups(demo).flatMap((g) => g.tabs.map((t) => t.id));
    expect(tabs).toContain("signin");
    expect(tabs).toContain("security");
    expect(tabs).toContain("notifications");
    // Archiving a folder as tags is found too: the section shows it disabled.
    expect(searchSettings("archive tags", demo).map((e) => e.key)).toContain("archiveAsTags");
  });
});
