import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SwipeableRow } from "../SwipeableRow";
import type { SwipeAction } from "@/lib/swipe";

const WIDTH = 400;

/** A touch event jsdom can dispatch (it has no Touch constructor). */
function touch(el: Element, type: string, x?: number, y = 100): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  const touches = x === undefined ? [] : [{ clientX: x, clientY: y }];
  Object.defineProperty(e, "touches", { value: touches });
  act(() => {
    el.dispatchEvent(e);
  });
  return e;
}

function swipe(el: Element, points: [number, number][], start: [number, number] = [200, 100]) {
  touch(el, "touchstart", ...start);
  const moves = points.map(([x, y]) => touch(el, "touchmove", x, y));
  touch(el, "touchend");
  return moves;
}

function setup(opts: { right?: SwipeAction; left?: SwipeAction; reducedMotion?: boolean } = {}) {
  const onAction = vi.fn().mockResolvedValue(undefined);
  const onClick = vi.fn();
  render(
    <SwipeableRow
      right={opts.right ?? "read"}
      left={opts.left ?? "archive"}
      unread
      flagged={false}
      reducedMotion={opts.reducedMotion ?? false}
      onAction={onAction}
    >
      <div data-testid="row" onClick={onClick}>
        Hello
      </div>
    </SwipeableRow>,
  );
  const row = screen.getByTestId("row");
  return { row, onAction, onClick, content: row.parentElement! };
}

describe("SwipeableRow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(WIDTH);
    Object.defineProperty(window, "innerWidth", { value: WIDTH, configurable: true });
    Object.defineProperty(navigator, "vibrate", { value: vi.fn(), configurable: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("follows the finger and shows the action under the row", () => {
    const { row, content } = setup();
    touch(row, "touchstart", 200);
    touch(row, "touchmove", 215);
    touch(row, "touchmove", 260);
    expect(content.style.transform).toBe("translateX(60px)");
    const bg = screen.getByTestId("swipe-background");
    expect(bg.textContent).toBe("Mark as read");
    expect(bg.dataset.armed).toBe("false");
  });

  it("shows an open envelope under an unread row (Mark as read)", () => {
    const { row } = setup();
    swipe(row, [[260, 100]]);
    const icons = [...document.querySelectorAll("svg")].map((i) => i.getAttribute("class") ?? "");
    expect(icons.some((c) => c.includes("lucide-mail-open"))).toBe(true);
  });

  it("swipe right past the threshold performs the right action and springs back", () => {
    const { row, onAction, content } = setup();
    swipe(row, [[215, 100], [370, 100]]);
    expect(onAction).toHaveBeenCalledWith("read");
    expect(content.style.transform).toBe("");
  });

  it("swipe left past the threshold slides the row out, then archives", () => {
    const { row, onAction, content } = setup();
    swipe(row, [[185, 100], [30, 100]]);
    expect(content.style.transform).toBe(`translateX(-${WIDTH}px)`);
    expect(onAction).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(onAction).toHaveBeenCalledWith("archive");
  });

  it("with reduced motion the action runs at once, without sliding", () => {
    const { row, onAction, content } = setup({ reducedMotion: true });
    swipe(row, [[185, 100], [30, 100]]);
    expect(onAction).toHaveBeenCalledWith("archive");
    expect(content.style.transition).toBe("none");
  });

  it("springs back without an action below the threshold", () => {
    const { row, onAction, content } = setup();
    swipe(row, [[215, 100], [300, 100]]);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onAction).not.toHaveBeenCalled();
    expect(content.style.transform).toBe("");
  });

  it("vibrates once when crossing the threshold", () => {
    const { row } = setup();
    swipe(row, [[215, 100], [300, 100], [370, 100], [380, 100]]);
    expect(navigator.vibrate).toHaveBeenCalledTimes(1);
    expect(navigator.vibrate).toHaveBeenCalledWith(10);
  });

  it("leaves vertical movement to the list: no preventDefault, no action", () => {
    const { row, onAction, content } = setup();
    const moves = swipe(row, [[203, 115], [320, 160]]);
    expect(moves.every((e) => !e.defaultPrevented)).toBe(true);
    expect(content.style.transform).toBe("");
    expect(onAction).not.toHaveBeenCalled();
  });

  it("stops the list scrolling only once a swipe is decided", () => {
    const { row } = setup();
    const moves = swipe(row, [[205, 100], [215, 102], [240, 104]]);
    expect(moves.map((e) => e.defaultPrevented)).toEqual([false, true, true]);
  });

  it("a side set to nothing does not move", () => {
    const { row, onAction, content } = setup({ left: "none" });
    swipe(row, [[185, 100], [30, 100]]);
    expect(content.style.transform).toBe("");
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onAction).not.toHaveBeenCalled();
  });

  it("a tap still opens the message, the click after a swipe does not", () => {
    const { row, onClick } = setup();
    touch(row, "touchstart", 200);
    touch(row, "touchend");
    act(() => row.click());
    expect(onClick).toHaveBeenCalledTimes(1);

    swipe(row, [[215, 100], [260, 100]]);
    act(() => row.click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("does not swipe while the page is pinch-zoomed in (the drag pans it)", () => {
    Object.defineProperty(window, "visualViewport", { value: { scale: 2 }, configurable: true });
    try {
      const { row, onAction, content } = setup();
      const moves = swipe(row, [[215, 100], [370, 100]]);
      expect(moves.some((e) => e.defaultPrevented)).toBe(false);
      expect(content.style.transform).toBe("");
      expect(onAction).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true });
    }
  });
});
