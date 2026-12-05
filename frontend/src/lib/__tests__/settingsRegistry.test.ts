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
    expect(settingsGroups().map((g) => g.label)).toEqual(["My account", "General", "Mail", "Calendar", "Server", "Administration"]);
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
    expect(top("signature")).toBe("Mailbox › Signatures");
    expect(top("gmail")).toBe("Connected accounts › Connected accounts");
    expect(top("smtp")).toBe("Mailbox › Send through another server");
    expect(top("deliver folder")).toBe("Connected accounts › Deliver to folder");
    expect(top("shortcuts")).toBe("Reading › Keyboard shortcuts");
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

  it("offers Administration only with the admin requirement", () => {
    const notAdmin = (r: SettingsRequirement) => r !== "admin";
    expect(availableGroups(notAdmin).map((g) => g.id)).not.toContain("admin");
    expect(searchSettings("add user", notAdmin)).toEqual([]);
    expect(availableGroups(all).find((g) => g.id === "admin")?.tabs.map((t) => t.id)).toEqual(["users"]);
    expect(top("add user")).toBe("Users › Add user");
    expect(top("audit")).toBe("Users › Administrators' log");
  });

  it("maps old tab names to the new tabs", () => {
    expect(normalizeSettingsTab("display")).toBe("appearance");
    expect(normalizeSettingsTab("filters")).toBe("filters");
    // Tabs that moved into My account keep their ids: old links still open them.
    for (const id of ["mailbox", "connected", "signin", "security", "status"]) expect(normalizeSettingsTab(id)).toBe(id);
    // Identities, Other accounts and Account moved with the accounts.
    expect(normalizeSettingsTab("identities")).toBe("mailbox");
    expect(normalizeSettingsTab("otherAccounts")).toBe("connected");
    expect(normalizeSettingsTab("account")).toBe("signin");
    expect(normalizeSettingsTab(undefined)).toBeNull();
    expect(normalizeSettingsTab("")).toBeNull();
  });

  describe("in Swedish", () => {
    afterEach(() => setTestLocale("en"));

    it("labels groups, tabs and settings in Swedish", () => {
      setTestLocale("sv");
      expect(settingsGroups().map((g) => g.label)).toEqual(["Mitt konto", "Allmänt", "E-post", "Kalender", "Server", "Administration"]);
      expect(settingsTab("mailbox")?.label).toBe("Brevlåda");
      expect(settingsTab("connected")?.label).toBe("Anslutna konton");
      expect(settingsTab("signin")?.label).toBe("Inloggning");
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
      // The accounts, by the words people use.
      expect(top("konto")).toBe("Anslutna konton › Anslutna konton");
      expect(top("gmail")).toBe("Anslutna konton › Anslutna konton");
      expect(top("outlook")).toBe("Anslutna konton › Anslutna konton");
      expect(top("hämta")).toBe("Anslutna konton › Hämta e-post från ett konto");
      expect(top("skicka")?.endsWith("Skicka via en annan server")).toBe(true);
      expect(top("skicka konto")).toBe("Anslutna konton › Skicka via ett konto");
      expect(top("smtp")).toBe("Brevlåda › Skicka via en annan server");
      expect(top("alias")).toBe("Brevlåda › Avsändaridentiteter");
      expect(top("avsändare")).toBe("Brevlåda › Avsändaridentiteter");
      expect(top("signatur")).toBe("Brevlåda › Signaturer");
    });
  });
});
