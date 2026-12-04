import { describe, it, expect } from "vitest";
import { withKeyword, withTag } from "../useTags";

describe("tag helpers", () => {
  it("adds and removes a keyword in a flag list, case-insensitively", () => {
    expect(withKeyword(["\\Seen"], "$label2", true)).toEqual(["\\Seen", "$label2"]);
    expect(withKeyword(["\\Seen", "$Label2"], "$label2", true)).toEqual(["\\Seen", "$label2"]);
    expect(withKeyword(["\\Seen", "$LABEL2", "network"], "$label2", false)).toEqual(["\\Seen", "network"]);
  });

  it("keeps a message's tags sorted by name and unique", () => {
    const work = { id: "w", name: "Work", color: "#f00", keyword: "$label2" };
    const later = { id: "l", name: "later", color: "#0f0", keyword: "$label5" };
    expect(withTag([work], later, true)).toEqual([later, work]);
    expect(withTag([later, work], work, true)).toEqual([later, work]);
    expect(withTag([later, work], work, false)).toEqual([later]);
  });
});
