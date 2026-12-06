import { describe, expect, it } from "vitest";
import { MAX_LINKIFY_CHARS, linkify, trimUrl, type LinkPiece } from "@/lib/linkify";

const links = (text: string) => linkify(text).filter((p) => p.kind !== "text");
const joined = (pieces: LinkPiece[]) => pieces.map((p) => p.text).join("");

describe("linkify", () => {
  it("gives the text back unchanged, pieces joined", () => {
    const text = "Hi,\n\nsee https://example.com/a?b=1&c=2#d or www.example.org.\n> quoted line www.example.net\nMail anna@example.com!";
    expect(joined(linkify(text))).toBe(text);
  });

  it("finds http(s) and www. links", () => {
    expect(links("Go to https://example.com/path now")).toEqual([
      { kind: "url", text: "https://example.com/path", href: "https://example.com/path" },
    ]);
    expect(links("plain http://example.com")[0]).toMatchObject({ href: "http://example.com/" });
    expect(links("see www.example.com/x")[0]).toEqual({ kind: "url", text: "www.example.com/x", href: "https://www.example.com/x" });
    expect(links("HTTPS://EXAMPLE.COM")[0]).toMatchObject({ text: "HTTPS://EXAMPLE.COM" });
  });

  it("leaves sentence punctuation and quotes outside the link", () => {
    const one = (t: string) => links(t).map((l) => l.text);
    expect(one("Read https://example.com/a.")).toEqual(["https://example.com/a"]);
    expect(one("Read https://example.com/a, then")).toEqual(["https://example.com/a"]);
    expect(one("(see https://example.com/a)")).toEqual(["https://example.com/a"]);
    expect(one("(see https://example.com/a).")).toEqual(["https://example.com/a"]);
    expect(one("https://en.wikipedia.org/wiki/Foo_(bar)")).toEqual(["https://en.wikipedia.org/wiki/Foo_(bar)"]);
    expect(one("(https://en.wikipedia.org/wiki/Foo_(bar))")).toEqual(["https://en.wikipedia.org/wiki/Foo_(bar)"]);
    expect(one("<https://example.com/a>")).toEqual(["https://example.com/a"]);
    expect(one('"https://example.com/a"')).toEqual(["https://example.com/a"]);
    expect(one("'https://example.com/a'")).toEqual(["https://example.com/a"]);
    expect(one("Is it https://example.com/a?")).toEqual(["https://example.com/a"]);
    expect(one("[https://example.com/a]")).toEqual(["https://example.com/a"]);
    expect(one("“https://example.com/a”")).toEqual(["https://example.com/a"]);
    expect(trimUrl("https://example.com/a)).")).toBe("https://example.com/a");
  });

  it("links addresses as mailto:", () => {
    expect(links("Write to anna.berg+news@mail.example.com.")).toEqual([
      { kind: "email", text: "anna.berg+news@mail.example.com", href: "mailto:anna.berg+news@mail.example.com" },
    ]);
    expect(links("<anna@example.com>")[0]).toMatchObject({ text: "anna@example.com" });
    expect(links("mailto:anna@example.com")[0]).toMatchObject({ text: "anna@example.com" });
    expect(links("(anna@example.com),")[0]).toMatchObject({ text: "anna@example.com" });
    expect(links("'anna@example.com'")[0]).toMatchObject({ text: "anna@example.com" });
  });

  it("does not link what is not an address or a link", () => {
    expect(links("a @ b, user@localhost, @handle, x@y.1, foo@.com, me@example.c")).toEqual([]);
    expect(links("awww.example.com and wwwexample")).toEqual([]);
    expect(links("www. alone and https:// alone")).toEqual([]);
    expect(links("ftp://example.com file:///etc/passwd javascript:alert(1)")).toEqual([]);
  });

  it("keeps an address inside a link as part of the link", () => {
    expect(links("https://example.com/unsubscribe?u=anna@example.com")).toEqual([
      { kind: "url", text: "https://example.com/unsubscribe?u=anna@example.com", href: "https://example.com/unsubscribe?u=anna@example.com" },
    ]);
  });

  it("handles international domain names", () => {
    const [url] = links("Besök https://bücher.example/köp.");
    expect(url.text).toBe("https://bücher.example/köp");
    expect(url.href).toBe("https://xn--bcher-kva.example/k%C3%B6p");
    expect(links("skriv till åsa@exempel.se")[0]).toMatchObject({ kind: "email", text: "åsa@exempel.se" });
  });

  it("keeps script-ish text as text", () => {
    const text = '<script>alert(1)</script> <a href="javascript:alert(1)">x</a> "><img src=x onerror=alert(1)>';
    const pieces = linkify(text);
    expect(pieces.filter((p) => p.kind !== "text")).toEqual([]);
    expect(joined(pieces)).toBe(text);
    // A link next to markup does not take the markup with it.
    expect(links('https://example.com/"><script>')[0]).toMatchObject({ text: "https://example.com/" });
  });

  it("stays fast on long lines and hostile input", () => {
    const hostile = [
      "a".repeat(200_000),
      "@".repeat(100_000),
      "a@".repeat(50_000),
      "www.)".repeat(40_000),
      "http://".repeat(30_000),
      ("x".repeat(50) + "@" + "y.".repeat(50) + " ").repeat(1500),
    ];
    for (const text of hostile) {
      const t0 = performance.now();
      const pieces = linkify(text);
      expect(performance.now() - t0).toBeLessThan(1500);
      expect(joined(pieces)).toBe(text);
    }
  });

  it("links a long URL and stops linking past the cap", () => {
    const long = `https://example.com/${"a".repeat(3000)}`;
    expect(links(long)[0]).toMatchObject({ text: long });
    const big = `${"word ".repeat(MAX_LINKIFY_CHARS / 5)}https://example.com/late`;
    const pieces = linkify(big);
    expect(pieces.filter((p) => p.kind !== "text")).toEqual([]);
    expect(joined(pieces)).toBe(big);
  });
});
