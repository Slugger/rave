import { describe, expect, it } from "vitest";
import { READER_SWIPE_ACTION_LABELS, SWIPE_ACTION_LABELS, swipeActionLabel } from "../swipe";
import { setTestLocale } from "@/test/intl";

describe("swipe action labels", () => {
  it("follow the language shown", () => {
    expect(SWIPE_ACTION_LABELS.spam).toBe("Move to spam");
    expect(READER_SWIPE_ACTION_LABELS.back).toBe("Back to the list");
    setTestLocale("sv");
    expect(SWIPE_ACTION_LABELS.spam).toBe("Flytta till skräppost");
    expect(swipeActionLabel("snooze")).toBe("Snooza");
    expect(READER_SWIPE_ACTION_LABELS.next).toBe("Nästa meddelande");
    expect(Object.keys(SWIPE_ACTION_LABELS)).toContain("archive");
  });
});
