import { describe, expect, it } from "vitest";
import { hasRemoteResources } from "../EmailRenderer";

describe("hasRemoteResources", () => {
  it("finds images, styles and stylesheets loaded from the web", () => {
    expect(hasRemoteResources('<img src="https://example.com/a.png">')).toBe(true);
    expect(hasRemoteResources('<img srcset="//example.com/a.png 2x">')).toBe(true);
    expect(hasRemoteResources('<div style="background:url(https://example.com/b.png)">')).toBe(true);
    expect(hasRemoteResources('<link rel="stylesheet" href="https://example.com/s.css">')).toBe(true);
  });

  it("ignores Outlook's originalsrc on a link, which nothing loads", () => {
    const outlook = '<a href="http://sensor.example/" originalsrc="http://sensor.example/" shash="x">sensor.example</a>';
    expect(hasRemoteResources(outlook)).toBe(false);
  });

  it("ignores attributes that merely end in src", () => {
    expect(hasRemoteResources('<a data-src="https://example.com/x">x</a>')).toBe(false);
  });
});
