import { describe, expect, it } from "vitest";
import {
  clearSearchMarks,
  markSearchTerms,
  matchRanges,
  normalizeRanges,
  searchTermPattern,
  splitHighlights,
} from "../highlight";

describe("search highlights", () => {
  it("cuts the text into plain and marked parts", () => {
    expect(splitHighlights("An invoice for March", [[3, 10], [15, 20]])).toEqual([
      { text: "An ", hit: false },
      { text: "invoice", hit: true },
      { text: " for ", hit: false },
      { text: "March", hit: true },
    ]);
  });

  it("merges overlapping and touching ranges and sorts them", () => {
    expect(normalizeRanges([[6, 9], [0, 4], [2, 5], [5, 6]], 20)).toEqual([[0, 9]]);
    expect(splitHighlights("New York", [[4, 8], [0, 8]])).toEqual([{ text: "New York", hit: true }]);
  });

  it("drops ranges that are empty, reversed, out of bounds or not numbers", () => {
    const bad = [[5, 2], [3, 3], [-4, 2], [7, 99], [Number.NaN, 4], [1.7, 2.2]] as unknown as [number, number][];
    expect(normalizeRanges(bad, 8)).toEqual([[0, 2], [7, 8]]);
    expect(splitHighlights("", [[0, 3]])).toEqual([{ text: "", hit: false }]);
    expect(splitHighlights("text", null)).toEqual([{ text: "text", hit: false }]);
  });

  it("counts UTF-16 units like the server", () => {
    expect(splitHighlights("😀 kaffe", [[3, 8]])).toEqual([
      { text: "😀 ", hit: false },
      { text: "kaffe", hit: true },
    ]);
  });
});

const hits = (query: string, text: string) =>
  matchRanges(text, searchTermPattern(query)).map(([s, e]) => text.slice(s, e));

describe("search terms in an opened message", () => {
  it("matches whole words, prefixes and phrases, not negated terms or filters", () => {
    expect(hits("invoice", "Invoice, invoices and reinvoice")).toEqual(["Invoice"]);
    expect(hits("budg*", "Budget and budgeting")).toEqual(["Budget", "budgeting"]);
    expect(hits('"quarterly report"', "the Quarterly  report, a report")).toEqual(["Quarterly  report"]);
    expect(hits("lunch -pizza NOT soup from:alice has:attachment", "lunch pizza soup alice")).toEqual(["lunch"]);
    expect(hits("alpha OR beta", "alpha or beta OR")).toEqual(["alpha", "beta"]);
    expect(searchTermPattern("from:alice in:Inbox -spam")).toBeNull();
  });

  it("handles non-ASCII words and regex characters", () => {
    expect(hits("SMÖRGÅS straße", "En smörgås på Straße")).toEqual(["smörgås", "Straße"]);
    expect(hits("c++ (draft)", "c draft")).toEqual(["c", "draft"]);
    expect(hits("a.b", "a.b axb")).toEqual(["a.b"]);
  });

  it("marks text nodes without touching the markup", () => {
    const root = document.createElement("div");
    root.innerHTML = '<p>The <a href="https://example.com/invoice">invoice</a> for <b>March</b></p><style>.invoice{}</style>';
    const before = root.innerHTML;
    expect(markSearchTerms(root, searchTermPattern("invoice march"))).toBe(2);
    expect([...root.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["invoice", "March"]);
    expect(root.querySelector("a")?.getAttribute("href")).toBe("https://example.com/invoice");
    expect(root.querySelector("style")?.textContent).toBe(".invoice{}");
    // Text that looks like markup stays text.
    const evil = document.createElement("div");
    evil.textContent = "<img src=x onerror=alert(1)> invoice";
    markSearchTerms(evil, searchTermPattern("img invoice"));
    expect(evil.querySelector("img")).toBeNull();
    expect(evil.textContent).toBe("<img src=x onerror=alert(1)> invoice");
    // Marking again (or with no search) leaves the message as it was.
    markSearchTerms(root, null);
    expect(root.innerHTML).toBe(before);
    markSearchTerms(root, searchTermPattern("for"));
    clearSearchMarks(root);
    expect(root.innerHTML).toBe(before);
  });
});
