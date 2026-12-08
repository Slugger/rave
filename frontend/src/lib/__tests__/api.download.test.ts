import { afterEach, describe, expect, it, vi } from "vitest";

import { apiDownload, dispositionFilename } from "../api";

describe("dispositionFilename", () => {
  it("prefers the UTF-8 name, then the plain one", () => {
    expect(dispositionFilename(`attachment; filename="M_te.eml"; filename*=UTF-8''M%C3%B6te.eml`)).toBe("Möte.eml");
    expect(dispositionFilename(`attachment; filename="plan.eml"`)).toBe("plan.eml");
    expect(dispositionFilename("attachment; filename=plan.eml")).toBe("plan.eml");
    expect(dispositionFilename(`attachment; filename="a.eml"; filename*=UTF-8''%E0%A4`)).toBe("a.eml");
    expect(dispositionFilename("attachment")).toBeNull();
    expect(dispositionFilename(null)).toBeNull();
  });
});

describe("apiDownload", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names the file as the server does when no name is given", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("From: a\r\n\r\nx", {
      status: 200,
      headers: { "content-type": "message/rfc822", "content-disposition": `attachment; filename="M_te.eml"; filename*=UTF-8''M%C3%B6te.eml` },
    })));
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    const names: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    try {
      await apiDownload("/messages/x/1/raw");
      await apiDownload("/messages/x/1/raw", "given.eml");
      expect(names).toEqual(["Möte.eml", "given.eml"]);
    } finally {
      click.mockRestore();
    }
  });
});
