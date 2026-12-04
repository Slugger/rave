import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReaderSwipeAction } from "@/lib/swipe";

const nav = vi.hoisted(() => ({
  previous: null as { folder: string; uid: number } | null,
  next: null as { folder: string; uid: number } | null,
  open: vi.fn(),
}));
vi.mock("@/hooks/useReaderNavigation", () => ({ useReaderNavigation: () => nav }));

import { ReaderSwipe, scrollBoxesAt } from "../ReaderSwipe";

const WIDTH = 400;

/** A touch event jsdom can dispatch (it has no Touch constructor). */
function touch(target: EventTarget, type: string, points: [number, number][] = []): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "touches", { value: points.map(([clientX, clientY]) => ({ clientX, clientY })) });
  act(() => {
    target.dispatchEvent(e);
  });
  return e;
}

function swipe(target: EventTarget, xs: number[], y = 200, start = 200) {
  touch(target, "touchstart", [[start, y]]);
  const moves = xs.map((x) => touch(target, "touchmove", [[x, y]]));
  touch(target, "touchend");
  return moves;
}

function setup(opts: { right?: ReaderSwipeAction; left?: ReaderSwipeAction; reducedMotion?: boolean; html?: string } = {}) {
  const onBack = vi.fn();
  render(
    <ReaderSwipe
      enabled
      right={opts.right ?? "next"}
      left={opts.left ?? "back"}
      reducedMotion={opts.reducedMotion ?? false}
      onBack={onBack}
    >
      <div data-testid="body" dangerouslySetInnerHTML={{ __html: opts.html ?? "<p>Hello</p>" }} />
    </ReaderSwipe>,
  );
  const body = screen.getByTestId("body");
  return { body, onBack, content: body.parentElement! };
}

describe("ReaderSwipe", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(WIDTH);
    Object.defineProperty(window, "innerWidth", { value: WIDTH, configurable: true });
    Object.defineProperty(navigator, "vibrate", { value: vi.fn(), configurable: true });
    nav.previous = { folder: "INBOX", uid: 9 };
    nav.next = { folder: "INBOX", uid: 7 };
    nav.open.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("follows the finger a little and names the action at the side", () => {
    const { body, content } = setup();
    touch(body, "touchstart", [[200, 200]]);
    touch(body, "touchmove", [[215, 200]]);
    touch(body, "touchmove", [[300, 200]]);
    expect(content.style.transform).toBe("translateX(40px)");
    const hint = screen.getByTestId("reader-swipe-hint");
    expect(hint.textContent).toBe("Next message");
    expect(hint.dataset.armed).toBe("false");
    touch(body, "touchmove", [[370, 200]]);
    expect(screen.getByTestId("reader-swipe-hint").dataset.armed).toBe("true");
  });

  it("past the threshold slides out, opens the next message and brings it in", () => {
    const { body, content } = setup();
    swipe(body, [215, 370]);
    expect(content.style.transform).toBe("translateX(100%)");
    expect(nav.open).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(200));
    expect(nav.open).toHaveBeenCalledWith({ folder: "INBOX", uid: 7 });
    expect(content.style.transform).toBe("translateX(-100%)");
    act(() => vi.advanceTimersByTime(20));
    expect(content.style.transform).toBe("translateX(0px)");
    act(() => vi.advanceTimersByTime(200));
    expect(content.style.transform).toBe("");
  });

  it("swipe left goes back to the list", () => {
    const { body, onBack } = setup();
    swipe(body, [185, 30]);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(nav.open).not.toHaveBeenCalled();
  });

  it("previous message, at once with reduced motion", () => {
    const { body } = setup({ left: "previous", reducedMotion: true });
    swipe(body, [185, 30]);
    expect(nav.open).toHaveBeenCalledWith({ folder: "INBOX", uid: 9 });
  });

  it("at the end of the list it springs back and does nothing", () => {
    nav.next = null;
    const { body, content } = setup();
    touch(body, "touchstart", [[200, 200]]);
    touch(body, "touchmove", [[215, 200]]);
    touch(body, "touchmove", [[390, 200]]);
    expect(screen.getByTestId("reader-swipe-hint").textContent).toBe("Last message");
    expect(screen.getByTestId("reader-swipe-hint").dataset.armed).toBe("false");
    expect(navigator.vibrate).not.toHaveBeenCalled();
    touch(body, "touchend");
    act(() => vi.advanceTimersByTime(500));
    expect(nav.open).not.toHaveBeenCalled();
    expect(content.style.transform).toBe("");
  });

  it("a vertical scroll is left alone", () => {
    const { body } = setup();
    touch(body, "touchstart", [[200, 200]]);
    const moves = [touch(body, "touchmove", [[203, 215]]), touch(body, "touchmove", [[300, 400]])];
    touch(body, "touchend");
    expect(moves.some((e) => e.defaultPrevented)).toBe(false);
    expect(nav.open).not.toHaveBeenCalled();
  });

  it("two fingers (pinch zoom) are ignored", () => {
    const { body, content } = setup();
    touch(body, "touchstart", [[200, 200], [250, 300]]);
    const move = touch(body, "touchmove", [[120, 200], [330, 300]]);
    touch(body, "touchend");
    expect(move.defaultPrevented).toBe(false);
    expect(content.style.transform).toBe("");
    expect(nav.open).not.toHaveBeenCalled();
  });

  it("content that scrolls sideways keeps scrolling until its edge", () => {
    const { body } = setup({ html: '<div id="wide" style="overflow-x:auto"><span id="cell">wide</span></div>' });
    const wide = body.querySelector("#wide") as HTMLElement;
    Object.defineProperty(wide, "scrollWidth", { value: 900 });
    Object.defineProperty(wide, "clientWidth", { value: 300 });
    Object.defineProperty(wide, "scrollLeft", { value: 0, writable: true });
    const cell = body.querySelector("#cell")!;
    expect(scrollBoxesAt(cell)).toEqual([wide]);

    // At its left edge: moving left scrolls the table, not the message.
    let moves = swipe(cell, [185, 120], 200, 200);
    expect(moves.some((e) => e.defaultPrevented)).toBe(false);
    // Moving right (towards the edge it is at) swipes.
    moves = swipe(cell, [215, 370]);
    expect(moves.at(-1)!.defaultPrevented).toBe(true);
    act(() => vi.advanceTimersByTime(200));
    expect(nav.open).toHaveBeenCalledTimes(1);
  });

  it("listens in the mail body's iframe too", async () => {
    vi.useRealTimers();
    render(
      <ReaderSwipe enabled right="next" left="back" reducedMotion onBack={vi.fn()}>
        <iframe title="Email content" />
      </ReaderSwipe>,
    );
    const frame = screen.getByTitle("Email content") as HTMLIFrameElement;
    const doc = frame.contentDocument!;
    doc.body.innerHTML = "<p>Mail</p>";
    // The parent finds the frame's (new) document on load.
    await act(async () => {
      frame.dispatchEvent(new Event("load"));
    });
    swipe(doc.body.firstChild!, [215, 370]);
    expect(nav.open).toHaveBeenCalledWith({ folder: "INBOX", uid: 7 });
  });
});
