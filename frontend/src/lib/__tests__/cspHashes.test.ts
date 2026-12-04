import { describe, expect, it } from "vitest";
import { cspHash, inlineScripts } from "../../../scripts/csp-hashes.mjs";

describe("csp-hashes", () => {
  it("collects inline scripts only", () => {
    const html = `<script src="/_next/a.js" async=""></script><script>self.__next_f.push([1,"x"])</script><SCRIPT type="module">
a()</SCRIPT >`;
    expect(inlineScripts(html)).toEqual([`self.__next_f.push([1,"x"])`, "\na()"]);
  });

  it("hashes the exact script text as CSP expects", () => {
    expect(cspHash("")).toBe("'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='");
    expect(cspHash("å")).not.toBe(cspHash("a"));
  });
});
