import { describe, expect, it } from "vitest";
import { safeLink } from "../safeLink";

describe("safeLink", () => {
  it("keeps web links", () => {
    expect(safeLink(" https://meet.example.com/abc ")).toBe("https://meet.example.com/abc");
    expect(safeLink("HTTP://example.com/")).toBe("HTTP://example.com/");
  });

  it("drops script, data and other schemes", () => {
    for (const bad of [
      "javascript:alert(1)",
      " JavaScript:alert(1)",
      "java\tscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox",
      "file:///etc/passwd",
      "/relative",
      "",
      null,
      undefined,
    ]) {
      expect(safeLink(bad)).toBeNull();
    }
  });

  it("allows tel: only when asked", () => {
    expect(safeLink("tel:+15550100")).toBeNull();
    expect(safeLink("tel:+15550100", { tel: true })).toBe("tel:+15550100");
    expect(safeLink("javascript:alert(1)", { tel: true })).toBeNull();
  });
});
