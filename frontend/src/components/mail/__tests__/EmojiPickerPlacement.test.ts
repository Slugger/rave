import { describe, expect, it } from "vitest";
import { placePicker } from "../EmojiPicker";

const VIEW = { left: 0, top: 0, width: 1200, height: 800 };

describe("placePicker", () => {
  it("goes below the button when there is room, above when asked and there is room", () => {
    expect(placePicker({ left: 100, top: 100, bottom: 130 }, VIEW)).toEqual({ left: 100, top: 134, width: 320, height: 380 });
    const above = placePicker({ left: 100, top: 700, bottom: 730 }, VIEW, "above");
    expect(above.top + above.height).toBe(696);
    expect(above.height).toBe(380);
  });

  it("stays inside the window: shifted left at the right edge, shorter when there is little room", () => {
    const p = placePicker({ left: 1150, top: 700, bottom: 730 }, VIEW);
    expect(p.left + p.width).toBeLessThanOrEqual(1192);
    // Little room below: above it.
    expect(p.top + p.height).toBeLessThanOrEqual(696);
    const phone = placePicker({ left: 300, top: 400, bottom: 430 }, { left: 0, top: 0, width: 320, height: 560 }, "above");
    expect(phone.width).toBe(304);
    expect(phone.left).toBe(8);
    expect(phone.top).toBeGreaterThanOrEqual(8);
    expect(phone.height).toBeLessThanOrEqual(400 - 4 - 8);
  });
});
