import { describe, expect, it } from "vitest";
import { canResize, formatBytes, needsAsking, scaledSize } from "../imageResize";

const file = (type: string, size: number) => ({ type, size, name: "x" }) as File;

describe("imageResize", () => {
  it("limits the longest side and never enlarges", () => {
    expect(scaledSize({ width: 4032, height: 3024 }, 1280)).toEqual({ width: 1280, height: 960 });
    expect(scaledSize({ width: 1000, height: 3000 }, 1280)).toEqual({ width: 427, height: 1280 });
    expect(scaledSize({ width: 300, height: 200 }, 1280)).toEqual({ width: 300, height: 200 });
  });

  it("asks only for large photos and screenshots, never for GIFs", () => {
    expect(needsAsking(file("image/jpeg", 3_000_000), { width: 4032, height: 3024 })).toBe(true);
    expect(needsAsking(file("image/png", 200_000), { width: 1200, height: 800 })).toBe(false);
    expect(needsAsking(file("image/png", 900_000), { width: 1200, height: 800 })).toBe(true);
    expect(canResize(file("image/gif", 5_000_000))).toBe(false);
  });

  it("formats sizes", () => {
    expect(formatBytes(80_000)).toBe("78 kB");
    expect(formatBytes(3_400_000)).toBe("3.2 MB");
  });
});
