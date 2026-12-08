import { describe, expect, it } from "vitest";
import { normalizeSenderEntry, remoteImageView } from "../remoteImages";
import { hasRemoteResources, stripRemoteResources } from "../remoteResources";

describe("remote images in the reader", () => {
  it("loads through the proxy when the setting lets it (today's default)", () => {
    expect(remoteImageView("load", false, true)).toEqual({ blockRemote: true, blockProxied: false, heldBack: false });
  });

  it("holds every image back, proxied ones too, until Show images", () => {
    expect(remoteImageView("ask", false, true)).toEqual({ blockRemote: true, blockProxied: true, heldBack: true });
    expect(remoteImageView("ask", false, false)).toEqual({ blockRemote: true, blockProxied: true, heldBack: true });
  });

  it("Show images loads them in every mode", () => {
    for (const decision of ["load", "ask", undefined] as const) {
      for (const proxy of [true, false]) {
        expect(remoteImageView(decision, true, proxy)).toEqual({ blockRemote: false, blockProxied: false, heldBack: false });
      }
    }
  });

  it("an allowed sender without the proxy loads straight from the sender", () => {
    expect(remoteImageView("load", false, false)).toEqual({ blockRemote: false, blockProxied: false, heldBack: false });
  });

  it("a server without the setting: the proxy decides, as before", () => {
    expect(remoteImageView(undefined, false, true).blockProxied).toBe(false);
    expect(remoteImageView(undefined, false, false).blockRemote).toBe(true);
  });
});

describe("images through the proxy held back", () => {
  const html =
    '<img src="/rav/api/img/u/1/s/x" srcset="/api/img/u/1/s/y 2x"><td background="/api/img/u/1/s/bg">' +
    '<div style="background:url(\'/api/img/u/1/s/z\')"></div><img src="cid:logo"><img src="/api/inline/abc/1/a.png">';

  it("strips them only when asked to", () => {
    expect(stripRemoteResources(html).hasRemote).toBe(false);
    const { cleaned, hasRemote } = stripRemoteResources(html, { proxied: true });
    expect(hasRemote).toBe(true);
    expect(cleaned).not.toMatch(/(?<![\w-])(?:src|srcset|background)="[^"]*\/api\/img\//);
    expect(cleaned).not.toMatch(/url\('[^']*\/api\/img\//);
    expect(cleaned).toContain('data-blocked-src="/rav/api/img/u/1/s/x"');
    // Inline parts stay.
    expect(cleaned).toContain('src="cid:logo"');
    expect(cleaned).toContain('src="/api/inline/abc/1/a.png"');
  });

  it("counts them for the banner only when held back", () => {
    expect(hasRemoteResources('<img src="/api/img/u/1/s/x">')).toBe(false);
    expect(hasRemoteResources('<img src="/api/img/u/1/s/x">', { proxied: true })).toBe(true);
  });
});

describe("allowed sender entries", () => {
  it("normalises addresses and domains", () => {
    expect(normalizeSenderEntry(" Anna@Example.COM ")).toBe("anna@example.com");
    expect(normalizeSenderEntry("@Example.com")).toBe("@example.com");
    expect(normalizeSenderEntry("example.com")).toBe("@example.com");
    expect(normalizeSenderEntry("anna@exämple.se")).toBe("anna@exämple.se");
  });

  it("refuses what is neither", () => {
    for (const bad of ["", "@", "anna@", "anna", "anna@localhost", "a b@example.com", "<a@example.com>", "a@-x.com", "a@x..com", "a@@example.com"]) {
      expect(normalizeSenderEntry(bad), bad).toBeNull();
    }
  });
});
