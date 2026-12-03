import { describe, expect, it } from "vitest";
import { linkInlineImages } from "../EmailRenderer";

describe("linkInlineImages", () => {
  it("numbers data: images and passes the base64 length and account", () => {
    const html = `<img src="data:image/png;base64,AQID"><div style="background:url(data:image/gif;base64,AQIDBA==)"></div>`;
    expect(linkInlineImages(html, "/api/messages/f/7/inline", "a@b")).toBe(
      `<img src="/api/messages/f/7/inline/0?len=4&account_id=a%40b"><div style="background:url(/api/messages/f/7/inline/1?len=8&account_id=a%40b)"></div>`,
    );
  });

  it("leaves other data: URIs alone", () => {
    const html = `<a href="data:text/plain;base64,AQID">x</a>`;
    expect(linkInlineImages(html, "/b", null)).toBe(html);
  });
});
