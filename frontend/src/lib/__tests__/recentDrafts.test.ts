import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetDraft, recallDraft, rememberDraft } from "../recentDrafts";

const draft = { to: "a@x.se", cc: "", bcc: "", subject: "Hej", body: "<p>ny text</p>", isHtml: true };

describe("recentDrafts", () => {
  afterEach(() => vi.useRealTimers());

  it("returns the last saved content for a few minutes", () => {
    vi.useFakeTimers();
    rememberDraft("u1", draft);
    expect(recallDraft("u1")?.body).toBe("<p>ny text</p>");
    vi.advanceTimersByTime(6 * 60_000);
    expect(recallDraft("u1")).toBeNull();
  });

  it("forgets a draft that was sent or discarded", () => {
    rememberDraft("u2", draft);
    forgetDraft("u2");
    expect(recallDraft("u2")).toBeNull();
  });
});
