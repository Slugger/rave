import { describe, expect, it } from "vitest";
import { escapeHtml, sanitizeHtml } from "../sanitize";
import { fuzzySearch } from "../fuzzySearch";

describe("sanitizeHtml", () => {
  it("drops scripts, handlers, styles and javascript: links but keeps content", () => {
    const out = sanitizeHtml(
      `<p style="color:red">hi</p><img src="x" onerror="alert(1)"><script>alert(2)</script><style>body{display:none}</style><a href="javascript:alert(3)">x</a>`,
    );
    expect(out).toContain(`<p style="color:red">hi</p>`);
    expect(out).not.toMatch(/onerror|<script|<style|javascript:/i);
  });

  it("escapes text", () => {
    expect(escapeHtml(`<b a="1">'&`)).toBe("&lt;b a=&quot;1&quot;&gt;&#39;&amp;");
  });
});

describe("fuzzySearch highlighting", () => {
  it("escapes names from mail headers", () => {
    const [r] = fuzzySearch([{ email: "x@example.com", name: "<img src=x onerror=alert(1)>", source: "known" }], "img");
    expect(r.highlightedName).not.toContain("<img");
    expect(r.highlightedName).toContain("<mark>");
    expect(r.highlightedName).toContain("&lt;");
  });
});
