import { afterEach, describe, expect, it } from "vitest";

import { listScopeParams, messageListKey, messageListsFilter, shownListKey } from "@/lib/messageLists";
import { useUiStore } from "@/stores/useUiStore";
import { parseQuickFilterSetting, quickFilterSetting } from "@/lib/quickFilters";
import { quickFiltersInQuery, removeQuickFilterFromQuery, toggleQuickFilterInQuery } from "@/lib/quickFilterSearch";

describe("list scopes: per-account inbox and quick filters", () => {
  afterEach(() => useUiStore.getState().setActiveFolder("INBOX"));

  it("keys each part of a folder apart, and keeps the old keys for the whole folder and a year", () => {
    expect(messageListKey("INBOX")).toEqual(["messages", "INBOX"]);
    expect(messageListKey("INBOX", { year: null, source: null, filters: [] })).toEqual(["messages", "INBOX"]);
    expect(messageListKey("Archive", 2025)).toEqual(["messages", "Archive", "year", 2025]);
    expect(messageListKey("Archive", { year: 2025 })).toEqual(["messages", "Archive", "year", 2025]);
    // Filter order does not make another list.
    expect(messageListKey("INBOX", { source: "3", filters: ["attachments", "unread"] })).toEqual(["messages", "INBOX", "view", "|3|unread,attachments"]);
    expect(messageListKey("INBOX", { filters: ["unread", "attachments"] })).toEqual(messageListKey("INBOX", { filters: ["attachments", "unread"] }));
    // Patched and invalidated with the folder's other lists, not with its counts.
    const { predicate } = messageListsFilter("INBOX");
    expect(predicate({ queryKey: messageListKey("INBOX", { source: "direct" }) })).toBe(true);
    expect(predicate({ queryKey: ["messages", "INBOX", "sources"] })).toBe(false);
  });

  it("asks the server for the part shown", () => {
    expect(listScopeParams(null)).toBe("");
    expect(listScopeParams({ source: "direct", filters: ["unread", "flagged", "attachments"] })).toBe(
      "&source=direct&unread=1&flagged=1&has_attachment=1",
    );
    expect(listScopeParams({ year: 2025, source: "7" })).toMatch(/^&year=2025&tz_offset=-?\d+&source=7$/);
  });

  it("toggles filters in a fixed order; opening another folder, year or account clears them", () => {
    const s = useUiStore.getState;
    s().setActiveSource("INBOX", "3");
    expect(s()).toMatchObject({ activeFolder: "INBOX", activeSource: "3", activeYear: null, listFilters: [] });
    s().toggleListFilter("attachments");
    s().toggleListFilter("unread");
    expect(s().listFilters).toEqual(["unread", "attachments"]);
    expect(shownListKey("INBOX")).toEqual(["messages", "INBOX", "view", "|3|unread,attachments"]);
    // Another folder's list is its whole list.
    expect(shownListKey("Archive")).toEqual(["messages", "Archive"]);
    s().toggleListFilter("unread");
    expect(s().listFilters).toEqual(["attachments"]);
    s().setActiveYear("Archive", 2024);
    expect(s()).toMatchObject({ activeSource: null, listFilters: [] });
    s().setActiveSource("INBOX", "direct");
    expect(s().activeYear).toBeNull();
    s().setListFilters(["flagged"]);
    s().setActiveFolder("Sent");
    expect(s()).toMatchObject({ activeSource: null, listFilters: [] });
  });
});

describe("the quick filter setting and the chips' search operators", () => {
  it("null is all chips, an empty string none, otherwise the chips listed", () => {
    expect(parseQuickFilterSetting(null)).toEqual(["unread", "flagged", "attachments"]);
    expect(parseQuickFilterSetting(undefined)).toEqual(["unread", "flagged", "attachments"]);
    expect(parseQuickFilterSetting("")).toEqual([]);
    expect(parseQuickFilterSetting("attachments,unread")).toEqual(["unread", "attachments"]);
    expect(quickFilterSetting(["attachments", "flagged", "unread"])).toBeNull();
    expect(quickFilterSetting([])).toBe("");
    expect(quickFilterSetting(["attachments", "unread"])).toBe("unread,attachments");
  });

  it("finds the operators in a query (not negated ones) and toggles whole tokens", () => {
    expect(quickFiltersInQuery("Has:Attachment IS:UNREAD is:flagged x")).toEqual(["unread", "flagged", "attachments"]);
    expect(quickFiltersInQuery("-is:unread -has:attachment invoice")).toEqual([]);
    expect(toggleQuickFilterInQuery("-is:unread invoice", "unread")).toBe("-is:unread invoice is:unread");
    expect(toggleQuickFilterInQuery("-is:unread invoice is:unread", "unread")).toBe("-is:unread invoice");
    expect(toggleQuickFilterInQuery("is:starred a is:starred", "flagged")).toBe("a");
    expect(removeQuickFilterFromQuery("has:attachment filename:x", "attachments")).toBe("filename:x");
  });
});
