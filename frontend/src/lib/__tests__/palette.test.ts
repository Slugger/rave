import { describe, expect, it } from "vitest";
import { customParams, hexToHsl, paletteVars } from "../palette";

describe("palette", () => {
  it("leaves the default palette to the stylesheet", () => {
    expect(paletteVars({ palette: "rave", accent: "#000000", tint: "warm" })).toBeNull();
  });

  it("builds every variable for presets in light and dark", () => {
    const v = paletteVars({ palette: "nordic", accent: "#000000", tint: "warm" })!;
    for (const key of ["background", "foreground", "primary", "primary-foreground", "border", "sidebar"]) {
      expect(v.light[key]).toMatch(/^hsl\(/);
      expect(v.dark[key]).toMatch(/^hsl\(/);
    }
    expect(v.light.background).not.toEqual(v.dark.background);
  });

  it("keeps a custom accent readable", () => {
    expect(hexToHsl("#ff0000")).toMatchObject({ h: 0, s: 100, l: 50 });
    const pale = customParams("#fffaf0", "cool"); // almost white
    expect(pale.l).toBeLessThanOrEqual(54);
    const dark = customParams("#0a0a14", "neutral"); // almost black
    expect(dark.l).toBeGreaterThanOrEqual(36);
    expect(dark.ld).toBeGreaterThanOrEqual(56);
  });
});
