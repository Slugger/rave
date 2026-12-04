import { afterEach, describe, expect, it } from "vitest";
import { formatFolderName } from "@/components/mail/FolderTree";
import { rememberSnoozedFolder } from "@/lib/snoozedFolder";
import { setTestLocale } from "@/test/intl";

afterEach(() => rememberSnoozedFolder(null));

describe("formatFolderName: Snoozed", () => {
  it("labels Rave's Snoozed folder in the language shown", () => {
    setTestLocale("sv");
    expect(formatFolderName("Snoozed")).toBe("Snoozade");
    setTestLocale("en");
    expect(formatFolderName("Snoozed")).toBe("Snoozed");
  });

  it("follows the folder the server reports, and leaves other folders called Snoozed alone", () => {
    setTestLocale("sv");
    rememberSnoozedFolder("INBOX.Snoozed");
    expect(formatFolderName("INBOX.Snoozed")).toBe("Snoozade");
    expect(formatFolderName("Snoozed")).toBe("Snoozed");
    expect(formatFolderName("Work/Snoozed")).toBe("Work/Snoozed");
  });
});
