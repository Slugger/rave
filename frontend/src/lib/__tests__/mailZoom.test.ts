import { describe, expect, it } from "vitest";
import {
  anchoredScroll,
  clampZoom,
  doubleTapTarget,
  DOUBLE_TAP_MS,
  fitScale,
  isDoubleTap,
  MAX_ZOOM,
  MIN_FIT_SCALE,
  pinchScale,
  refitScale,
  startPinch,
} from "../mailZoom";

describe("fitScale", () => {
  it("leaves a mail that fits the pane alone", () => {
    expect(fitScale(390, 390)).toBe(1);
    expect(fitScale(200, 390)).toBe(1);
    // A pixel of rounding is not worth shrinking for.
    expect(fitScale(391, 390)).toBe(1);
  });

  it("shrinks a 600 px newsletter (plus padding) to a phone's pane", () => {
    const s = fitScale(632, 390);
    expect(s).toBeCloseTo(390 / 632, 2);
    // Rounded down: the scaled mail is never wider than the pane.
    expect(632 * s).toBeLessThanOrEqual(390);
  });

  it("never goes below the minimum (wider mails scroll sideways there)", () => {
    expect(fitScale(2000, 390)).toBe(MIN_FIT_SCALE);
    expect(fitScale(2000, 390, 0.25)).toBe(0.25);
  });

  it("does nothing without a measurement", () => {
    expect(fitScale(0, 390)).toBe(1);
    expect(fitScale(632, 0)).toBe(1);
    expect(fitScale(Number.NaN, 390)).toBe(1);
  });
});

describe("clampZoom", () => {
  it("keeps the zoom between fit and the maximum", () => {
    expect(clampZoom(0.3, 0.6)).toBe(0.6);
    expect(clampZoom(1.2, 0.6)).toBe(1.2);
    expect(clampZoom(5, 0.6)).toBe(MAX_ZOOM);
    expect(clampZoom(Number.NaN, 0.6)).toBe(0.6);
  });
});

describe("pinch", () => {
  it("scales with the fingers' distance from where they started", () => {
    const st = startPinch(0.6, { x: 100, y: 100 }, { x: 200, y: 100 })!;
    expect(pinchScale(st, { x: 50, y: 100 }, { x: 250, y: 100 }, 0.6)).toBeCloseTo(1.2);
    // Pinching out does not go below fit, in does not go past the maximum.
    expect(pinchScale(st, { x: 140, y: 100 }, { x: 160, y: 100 }, 0.6)).toBe(0.6);
    expect(pinchScale(st, { x: 0, y: 0 }, { x: 1000, y: 0 }, 0.6)).toBe(MAX_ZOOM);
  });

  it("ignores fingers on top of each other", () => {
    expect(startPinch(1, { x: 10, y: 10 }, { x: 12, y: 11 })).toBeNull();
  });

  it("keeps the content under the fingers in place", () => {
    // Point 100 px into the scroll box at scale 0.5, box scrolled by 40:
    // unscaled 280; at scale 1 it is at 280, so to stay at 100 scroll 180.
    expect(anchoredScroll(40, 100, 0.5, 1, 100)).toBeCloseTo(180);
    // The fingers moved 20 px right while pinching: the content goes along.
    expect(anchoredScroll(40, 100, 0.5, 1, 120)).toBeCloseTo(160);
    // Content that starts 30 px down (the mail below other things).
    expect(anchoredScroll(0, 130, 0.5, 1, 130, 30)).toBeCloseTo(100);
    // Same scale, same spot: no change.
    expect(anchoredScroll(55, 80, 0.7, 0.7, 80, 12)).toBeCloseTo(55);
  });
});

describe("double tap", () => {
  it("needs two quick taps close together", () => {
    const a = { time: 1000, x: 100, y: 100 };
    expect(isDoubleTap(null, a)).toBe(false);
    expect(isDoubleTap(a, { time: 1200, x: 110, y: 105 })).toBe(true);
    expect(isDoubleTap(a, { time: 1000 + DOUBLE_TAP_MS + 1, x: 100, y: 100 })).toBe(false);
    expect(isDoubleTap(a, { time: 1100, x: 200, y: 100 })).toBe(false);
  });

  it("toggles between fit and 100 %", () => {
    expect(doubleTapTarget(0.6, 0.6)).toBe(1);
    expect(doubleTapTarget(1, 0.6)).toBe(0.6);
    // From a pinch, back to fit.
    expect(doubleTapTarget(1.7, 0.6)).toBe(0.6);
    expect(doubleTapTarget(1.7, 1)).toBe(1);
  });

  it("does nothing on a mail that fits at 100 %", () => {
    expect(doubleTapTarget(1, 1)).toBeNull();
  });
});

describe("refitScale", () => {
  it("keeps a mail at fit when the pane changes", () => {
    expect(refitScale(0.6, 0.6, 0.9)).toBe(0.9);
    expect(refitScale(1, 1, 0.6)).toBe(0.6);
  });

  it("keeps the reader's zoom, within the new limits", () => {
    expect(refitScale(1.5, 0.6, 0.8)).toBe(1.5);
    expect(refitScale(0.7, 0.6, 0.8)).toBe(0.8);
  });
});
