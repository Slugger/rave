import { describe, expect, it } from "vitest";
import { mentionsAttachment, needsAttachmentReminder, ownText } from "../attachmentReminder";
import { setTestLocale } from "@/test/intl";

describe("mentionsAttachment", () => {
  it.each([
    "I attach the report",
    "See the attached file.",
    "The attachment is the invoice",
    "Two attachments follow",
    "Please find enclosed my CV",
    "Jag bifogar fakturan",
    "Bifoga gärna kvittot",
    "Se bifogad fil",
    "Bifogat finns protokollet",
    "De bifogade filerna",
    "Fakturan bifogas",
    "Bilagorna kommer",
    "Se bilaga 2",
    "Bilagan är stor",
    "Alla bilagor finns här",
    "Siehe Anhang",
    "Im ANHANG finden Sie",
    "Die Datei ist angehängt.",
  ])("finds %j", (text) => {
    expect(mentionsAttachment(text)).toBe(true);
  });

  it.each([
    "",
    "Thanks for the update",
    "He is attentive",
    "Vi ses i morgon",
    "Bilagd är inget ord", // not in the list
    "unattached", // a different word
    "bilagans", // not a listed form
  ])("ignores %j", (text) => {
    expect(mentionsAttachment(text)).toBe(false);
  });
});

describe("ownText", () => {
  it("drops the quote and the signature from HTML", () => {
    const html =
      '<p>Hi Bob,</p><p>see you.</p>' +
      '<div class="email-signature" data-signature="true"><p>-- </p><p>Attachments: none</p></div>' +
      "<p>On Mon, Alice wrote:</p><blockquote><p>I attached the file</p></blockquote>";
    const text = ownText(html, true);
    expect(text).toContain("Hi Bob");
    expect(text).not.toMatch(/attach/i);
  });

  it("drops a forwarded message from HTML", () => {
    const html = "<p>FYI</p><p>---------- Forwarded message ----------</p><p>See the attached report</p>";
    expect(ownText(html, true)).not.toMatch(/attach/i);
  });

  it("drops a forward made in Swedish, in either language", () => {
    const sv = "Hej\n---------- Vidarebefordrat meddelande ----------\nSe bifogad fil";
    const en = "Hej\n---------- Forwarded message ----------\nSe bifogad fil";
    setTestLocale("sv");
    expect(ownText(sv, false)).toBe("Hej");
    expect(ownText(en, false)).toBe("Hej");
    expect(ownText(`<p>Hej</p><p>${sv.split("\n")[1]}</p><p>Se bilagan</p>`, true)).not.toMatch(/bilaga/i);
  });

  it("keeps paragraphs apart", () => {
    expect(mentionsAttachment(ownText("<p>Hello</p><p>attached</p>", true))).toBe(true);
    expect(mentionsAttachment(ownText("<p>bif</p><p>ogat</p>", true))).toBe(false);
  });

  it("drops quoted lines and the signature from plain text", () => {
    const text = "Hi\n> I attached it\nThanks\n-- \nBilaga: none";
    expect(ownText(text, false)).toBe("Hi\nThanks");
  });
});

describe("needsAttachmentReminder", () => {
  it("asks only when the text mentions one and none is added", () => {
    expect(needsAttachmentReminder("<p>See attached</p>", true, 0)).toBe(true);
    expect(needsAttachmentReminder("<p>See attached</p>", true, 1)).toBe(false);
    expect(needsAttachmentReminder("<p>See you</p>", true, 0)).toBe(false);
    expect(needsAttachmentReminder("Se bifogad fil", false, 0)).toBe(true);
  });
});
