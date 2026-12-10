import { describe, expect, it } from "vitest";
import { placeAboveSelection } from "@/lib/textareaCaret";

describe("placeAboveSelection", () => {
  const view = { width: 1000, height: 800 };
  const size = { width: 200, height: 40 };
  it("goes above the selection, inside the window", () => {
    expect(placeAboveSelection({ left: 300, top: 600, height: 20 }, size, view)).toEqual({ left: 284, top: 554, below: false });
    expect(placeAboveSelection({ left: 950, top: 600, height: 20 }, size, view).left).toBe(792);
    expect(placeAboveSelection({ left: 0, top: 600, height: 20 }, size, view).left).toBe(8);
  });
  it("goes below when there is no room above", () => {
    expect(placeAboveSelection({ left: 300, top: 20, height: 20 }, size, view)).toEqual({ left: 284, top: 46, below: true });
  });
});
