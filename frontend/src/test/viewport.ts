import { vi } from "vitest";
import { refreshLayout } from "@/lib/layout";

function setSize(w: number, h: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: w });
  Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: h });
}

/** jsdom's own window size back (call after fakeViewport, with vi.unstubAllGlobals). */
export function resetViewport() {
  setSize(1024, 768);
}

/**
 * A window of the given size (CSS px) whose matchMedia evaluates the queries
 * of lib/breakpoints (comma = or, `and` = and, `width`/`height` ranges in rem
 * at 16px), with the layout (lib/layout) taken from it. `resize` changes the
 * size and fires the window's resize event, like a browser.
 */
export function fakeViewport(width: number, height: number) {
  const evaluate = (query: string) =>
    query.split(",").some((part) =>
      part.split(" and ").every((cond) => {
        const m = /\((width|height)\s*(>=|<)\s*([\d.]+)rem\)/.exec(cond.trim());
        if (!m) throw new Error(`unexpected media condition: ${cond}`);
        const value = m[1] === "width" ? window.innerWidth : window.innerHeight;
        const px = Number(m[3]) * 16;
        return m[2] === ">=" ? value >= px : value < px;
      }),
    );
  setSize(width, height);
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return evaluate(query);
    },
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  refreshLayout();
  return {
    evaluate,
    resize(w: number, h: number) {
      setSize(w, h);
      window.dispatchEvent(new Event("resize"));
    },
  };
}
