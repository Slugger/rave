import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useIsMobile } from "../useIsMobile";
import { useIsCompactDesktop } from "../useMediaQuery";
import { COMPACT_DESKTOP_QUERY, DESKTOP_QUERY, PHONE_QUERY } from "@/lib/breakpoints";

/**
 * A matchMedia that evaluates the queries of lib/breakpoints (comma = or,
 * `and` = and, `width`/`height` ranges in rem at 16px) against a viewport
 * that the test can resize, firing change events like a browser.
 */
function fakeViewport(width: number, height: number) {
  const viewport = { width, height };
  const listeners = new Map<string, Set<() => void>>();
  const evaluate = (query: string) =>
    query.split(",").some((part) =>
      part.split(" and ").every((cond) => {
        const m = /\((width|height)\s*(>=|<)\s*([\d.]+)rem\)/.exec(cond.trim());
        if (!m) throw new Error(`unexpected media condition: ${cond}`);
        const value = viewport[m[1] as "width" | "height"];
        const px = Number(m[3]) * 16;
        return m[2] === ">=" ? value >= px : value < px;
      }),
    );
  const last = new Map<string, boolean>();
  vi.stubGlobal("matchMedia", (query: string) => {
    last.set(query, evaluate(query));
    return {
      get matches() {
        return evaluate(query);
      },
      media: query,
      addEventListener: (_: string, cb: () => void) => {
        if (!listeners.has(query)) listeners.set(query, new Set());
        listeners.get(query)!.add(cb);
      },
      removeEventListener: (_: string, cb: () => void) => listeners.get(query)?.delete(cb),
    };
  });
  return {
    evaluate,
    resize(w: number, h: number) {
      viewport.width = w;
      viewport.height = h;
      for (const [query, cbs] of listeners) {
        const now = evaluate(query);
        if (now !== last.get(query)) {
          last.set(query, now);
          cbs.forEach((cb) => cb());
        }
      }
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("the phone/desktop split", () => {
  it.each([
    // [width, height, phone, compact desktop]
    [390, 844, true, false], // phone
    [671, 900, true, false], // just too narrow, however tall
    [691, 730, false, true], // foldable inner screen (Oppo Find N6, 3.25×)
    [750, 825, false, true], // a larger foldable inner screen
    [672, 600, false, true], // the smallest size that counts
    [750, 599, true, false], // too short for the narrow rule
    [900, 420, true, false], // phone sideways: wide but short
    [932, 430, true, false], // a large phone sideways
    [740, 360, true, false],
    [767, 500, true, false],
    [768, 480, false, true], // wide enough, and just tall enough
    [768, 479, true, false],
    [1024, 400, false, false], // from lg always the desktop layout
    [820, 1180, false, true], // tablet portrait
    [1023, 700, false, true],
    [1024, 768, false, false], // three columns from lg
    [1440, 900, false, false],
  ])("%i × %i: phone %s, compact desktop %s", (w, h, phone, compact) => {
    fakeViewport(w, h);
    expect(renderHook(() => useIsMobile()).result.current).toBe(phone);
    expect(renderHook(() => useIsCompactDesktop()).result.current).toBe(compact);
  });

  it("the phone and desktop queries are each other's complement", () => {
    const vp = fakeViewport(0, 0);
    for (let w = 600; w <= 1100; w += 0.5) {
      for (const h of [300, 479, 479.5, 480, 599, 599.5, 600, 601, 699, 700, 1200]) {
        vp.resize(w, h);
        expect(vp.evaluate(PHONE_QUERY)).toBe(!vp.evaluate(DESKTOP_QUERY));
        if (vp.evaluate(COMPACT_DESKTOP_QUERY)) expect(vp.evaluate(DESKTOP_QUERY) && w < 1024).toBe(true);
      }
    }
  });

  it("follows a fold, unfold and rotation", () => {
    const vp = fakeViewport(390, 844);
    const { result } = renderHook(() => useIsMobile());
    expect(result.current).toBe(true);
    act(() => vp.resize(750, 825)); // unfolded
    expect(result.current).toBe(false);
    act(() => vp.resize(825, 750)); // unfolded, rotated
    expect(result.current).toBe(false);
    act(() => vp.resize(390, 844)); // folded again
    expect(result.current).toBe(true);
    act(() => vp.resize(740, 360)); // phone sideways
    expect(result.current).toBe(true);
  });

  it("is false on the server and without matchMedia", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(renderHook(() => useIsMobile()).result.current).toBe(false);
  });
});
