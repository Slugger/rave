import { afterEach, describe, expect, it } from "vitest";
import { setTestLocale } from "@/test/intl";
import {
  availableGroups,
  normalizeSettingsTab,
  searchSettings,
  settingsEntry,
  settingsGroups,
  SETTINGS_INDEX,
  settingsTab,
  type SettingsRequirement,
} from "../settingsRegistry";

const all = () => true;
const top = (q: string, has: (r: SettingsRequirement) => boolean = all) => {
  const [first] = searchSettings(q, has);
  return first ? `${settingsTab(first.tab)?.label} › ${first.label}` : null;
};

describe("settings registry", () => {
  it("lists every indexed setting under a tab that exists, with an anchor id", () => {
    for (const entry of SETTINGS_INDEX) {
      expect(settingsTab(entry.tab), entry.key).toBeDefined();
      expect(settingsEntry(entry).label, entry.key).toBeTruthy();
      expect(entry.id).toMatch(/^setting-[a-z0-9-]+$/);
    }
    const tabs = settingsGroups().flatMap((g) => g.tabs.map((t) => t.id));
    expect(new Set(tabs).size).toBe(tabs.length);
    expect(settingsGroups().map((g) => g.label)).toEqual(["General", "Mail", "Calendar", "Account"]);
  });

  it("finds settings by label, description and synonyms", () => {
    expect(top("dark")).toBe("Appearance › Theme");
    expect(top("iso")).toBe("Appearance › Date format");
    expect(top("date")).toBe("Appearance › Date format");
    expect(top("swipe")).toBe("Mobile › Swipe actions");
    expect(top("password")).toBe("Security › Password");
    expect(top("2fa")).toBe("Security › Authenticator app");
    expect(top("totp")).toBe("Security › Authenticator app");
    expect(top("out of office")).toBe("Vacation › Vacation responder");
    expect(top("signature")).toBe("Identities › Signatures");
    expect(top("Reindex")).toBe("Status › Rebuild search index");
  });

  it("needs every word to match the start of a word", () => {
    expect(searchSettings("zzz")).toEqual([]);
    expect(searchSettings("   ")).toEqual([]);
    expect(searchSettings("theme blah")).toEqual([]);
    // "ark" is inside "dark" but starts no word.
    expect(searchSettings("ark").map((e) => e.label)).not.toContain("Theme");
  });

  it("leaves out what this server does not offer", () => {
    const none = () => false;
    expect(top("password", none)).toBeNull();
    expect(searchSettings("pgp", none)).toEqual([]);
    expect(searchSettings("pgp", all).map((e) => e.label)).toContain("PGP keys");
    const tabs = availableGroups(none).flatMap((g) => g.tabs.map((t) => t.id));
    expect(tabs).not.toContain("pgp");
    expect(tabs).toContain("status");
  });

  it("maps old tab names to the new tabs", () => {
    expect(normalizeSettingsTab("display")).toBe("appearance");
    expect(normalizeSettingsTab("filters")).toBe("filters");
    expect(normalizeSettingsTab(undefined)).toBeNull();
    expect(normalizeSettingsTab("")).toBeNull();
  });

  describe("in Swedish", () => {
    afterEach(() => setTestLocale("en"));

    it("labels groups, tabs and settings in Swedish", () => {
      setTestLocale("sv");
      expect(settingsGroups().map((g) => g.label)).toEqual(["Allmänt", "E-post", "Kalender", "Konto"]);
      expect(settingsTab("vacation")?.label).toBe("Frånvaro");
    });

    it("finds settings by Swedish words, without accents, and by English ones", () => {
      setTestLocale("sv");
      expect(top("mörkt")).toBe("Utseende › Tema");
      expect(top("morkt")).toBe("Utseende › Tema");
      expect(top("frånvaro")).toBe("Frånvaro › Frånvaromeddelande");
      expect(top("språk")).toBe("Utseende › Språk");
      expect(top("tvåstegsverifiering")).toBe("Säkerhet › Autentiseringsapp");
      expect(top("lösenord")).toBe("Säkerhet › Lösenord");
      expect(top("dark")).toBe("Utseende › Tema");
      expect(top("out of office")).toBe("Frånvaro › Frånvaromeddelande");
    });
  });
});
