import { describe, expect, it } from "vitest";
import { chatLayoutFor, shownLabel } from "@/lib/chat";

describe("chatLayoutFor", () => {
  it("follows the network unless a layout is chosen", () => {
    for (const n of ["whatsapp", "signal", "gmessages", "telegram"]) expect(chatLayoutFor("auto", n)).toBe("bubbles");
    expect(chatLayoutFor(undefined, "slack")).toBe("compact");
    expect(chatLayoutFor("auto", null)).toBe("compact");
    expect(chatLayoutFor("compact", "whatsapp")).toBe("compact");
    expect(chatLayoutFor("bubbles", null)).toBe("bubbles");
    expect(chatLayoutFor("sideways", "whatsapp")).toBe("bubbles");
  });
});

describe("shownLabel", () => {
  it("is null for text and only says unreadable for utd kinds", () => {
    expect(shownLabel({ kind: "message", body: "hi" })).toBeNull();
    expect(shownLabel({ kind: "message", body: null })).toBeNull();
    expect(shownLabel({ kind: "utd", body: null })).toEqual({ key: "unreadable" });
    expect(shownLabel({ kind: "utd:MissingMegolmSession", body: null })).toEqual({ key: "unreadable" });
    expect(shownLabel({ kind: "redacted", body: null })).toEqual({ key: "deleted" });
    expect(shownLabel({ kind: "something-new", body: null })).toEqual({ key: "unsupported" });
    // An older server without kinds: no body meant unreadable.
    expect(shownLabel({ body: null })).toEqual({ key: "unreadable" });
    expect(shownLabel({ body: "hi" })).toBeNull();
  });

  it("names media, stickers, polls and calls", () => {
    expect(shownLabel({ kind: "media", msgtype: "m.image", filename: "IMG_1.jpg", body: null })).toEqual({ key: "photo" });
    expect(shownLabel({ kind: "media", msgtype: "m.video", body: null })).toEqual({ key: "video" });
    expect(shownLabel({ kind: "media", msgtype: "m.audio", body: null })).toEqual({ key: "audio" });
    expect(shownLabel({ kind: "media", msgtype: "m.file", filename: "report.pdf", body: null })).toEqual({ key: "fileNamed", name: "report.pdf" });
    expect(shownLabel({ kind: "media", msgtype: "m.file", body: null })).toEqual({ key: "file" });
    expect(shownLabel({ kind: "sticker", body: "thumbs up" })).toEqual({ key: "sticker" });
    expect(shownLabel({ kind: "poll", body: "Lunch?" })).toEqual({ key: "pollNamed", question: "Lunch?" });
    expect(shownLabel({ kind: "call", body: null })).toEqual({ key: "call" });
    // A bridge's call notice (WhatsApp): voice or video.
    expect(shownLabel({ kind: "call", body: "Incoming call.", call_type: "voice" })).toEqual({ key: "callVoice" });
    expect(shownLabel({ kind: "call", body: "Incoming video call.", call_type: "video" })).toEqual({ key: "callVideo" });
  });
});
