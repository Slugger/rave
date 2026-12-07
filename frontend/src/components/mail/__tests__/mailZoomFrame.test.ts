import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fitScale, MAIL_ZOOM_EVENT, MAX_ZOOM } from "@/lib/mailZoom";
import { attachMailZoom, type MailZoomView } from "../mailZoomFrame";

/** A community digest with 600 px tables, 190 px images and a width="auto" logo. */
const FIXTURE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/wide-newsletter.html"), "utf8");

const PANE = 390;
const PADDING = 16;

/**
 * The mail's document as the iframe would have it. jsdom has no layout, so
 * the widths a browser would measure are given: `contentWidth` is how wide
 * the mail's layout is (the newsletter's 600 px table), the pane is a phone's.
 */
function mailDocument(html: string, contentWidth: number, contentHeight = 1200) {
  const doc = document.implementation.createHTMLDocument("mail");
  doc.body.innerHTML = html;
  const def = (el: Element, prop: string, get: () => number) =>
    Object.defineProperty(el, prop, { configurable: true, get });
  def(doc.documentElement, "clientWidth", () => PANE);
  def(doc.documentElement, "scrollWidth", () => PANE);
  def(doc.documentElement, "clientHeight", () => 150);
  def(doc.documentElement, "scrollHeight", () => contentHeight);
  def(doc.documentElement, "offsetHeight", () => contentHeight);
  def(doc.body, "scrollWidth", () => Math.max(PANE, contentWidth + 2 * PADDING));
  def(doc.body, "scrollHeight", () => contentHeight);
  def(doc.body, "offsetHeight", () => contentHeight);
  let left = 0;
  Object.defineProperty(doc.body, "scrollLeft", { configurable: true, get: () => left, set: (v: number) => (left = v) });
  return doc;
}

function setup(html: string, contentWidth: number) {
  const doc = mailDocument(html, contentWidth);
  const scroller = document.createElement("div");
  const iframe = document.createElement("iframe");
  scroller.appendChild(iframe);
  document.body.appendChild(scroller);
  Object.defineProperty(scroller, "clientHeight", { configurable: true, get: () => 500 });
  let top = 0;
  Object.defineProperty(scroller, "scrollTop", { configurable: true, get: () => top, set: (v: number) => (top = v) });
  const views: MailZoomView[] = [];
  const zoomEvents = vi.fn();
  doc.addEventListener(MAIL_ZOOM_EVENT, zoomEvents);
  const zoom = attachMailZoom({ iframe, doc, scroller, onChange: (v) => views.push(v) });
  return { doc, iframe, scroller, zoom, views, zoomEvents, last: () => views[views.length - 1] };
}

/** A touch event jsdom can dispatch (it has no Touch constructor). */
function touch(target: EventTarget, type: string, points: [number, number][] = []): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "touches", { value: points.map(([clientX, clientY]) => ({ clientX, clientY })) });
  target.dispatchEvent(e);
  return e;
}

function tap(target: EventTarget, x: number, y: number) {
  touch(target, "touchstart", [[x, y]]);
  return touch(target, "touchend");
}

const zoomOf = (doc: Document) => doc.body.style.getPropertyValue("zoom");

describe("attachMailZoom", () => {
  let now = 10_000;
  beforeEach(() => {
    now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("shrinks the 600 px newsletter to the phone's pane", () => {
    const { doc, iframe, last, zoomEvents } = setup(FIXTURE, 600);
    const fit = fitScale(600 + 2 * PADDING, PANE);
    expect(fit).toBeLessThan(0.65);
    expect(zoomOf(doc)).toBe(String(fit));
    expect(last()).toEqual({ fit, scale: fit });
    // As tall as the scaled mail, not the unscaled one.
    expect(iframe.style.height).toBe(`${Math.ceil(1200 * fit)}px`);
    expect(zoomEvents).toHaveBeenCalled();
    // The browser's own pinch zoom is off inside the mail; panning stays.
    expect(doc.body.style.getPropertyValue("touch-action")).toBe("pan-x pan-y");
  });

  it("leaves a mail that fits alone", () => {
    const { doc, iframe, last } = setup("<p>Short and narrow.</p>", 300);
    expect(zoomOf(doc)).toBe("");
    expect(last()).toEqual({ fit: 1, scale: 1 });
    // The height it always had (the document's, at least the pane's).
    expect(iframe.style.height).toBe("1200px");
  });

  it("toggles between fit and 100 % on a double tap", () => {
    const { doc, last } = setup(FIXTURE, 600);
    const fit = last().fit;
    tap(doc.body, 100, 200);
    now += 150;
    const second = tap(doc.body, 105, 204);
    expect(second.defaultPrevented).toBe(true);
    expect(last().scale).toBe(1);
    expect(zoomOf(doc)).toBe("");
    now += 1000;
    tap(doc.body, 100, 200);
    now += 150;
    tap(doc.body, 100, 200);
    expect(last().scale).toBe(fit);
  });

  it("keeps the tapped spot in place when zooming in", () => {
    const { doc, scroller, last } = setup(FIXTURE, 600);
    const fit = last().fit;
    tap(doc.body, 200, 300);
    now += 100;
    tap(doc.body, 200, 300);
    // Content under x = 200 was at 200 / fit unscaled; at 100 % it stays under 200.
    expect(doc.body.scrollLeft).toBeCloseTo(200 / fit - 200);
    expect(scroller.scrollTop).toBeCloseTo(300 / fit - 300);
  });

  it("does not take slow taps, moved taps or a mail that fits", () => {
    const { doc, views } = setup(FIXTURE, 600);
    const before = views.length;
    tap(doc.body, 100, 100);
    now += 600;
    tap(doc.body, 100, 100);
    touch(doc.body, "touchstart", [[100, 100]]);
    touch(doc.body, "touchmove", [[160, 100]]);
    touch(doc.body, "touchend");
    expect(views.length).toBe(before);

    const fitting = setup("<p>Narrow</p>", 300);
    tap(fitting.doc.body, 50, 50);
    now += 100;
    expect(tap(fitting.doc.body, 50, 50).defaultPrevented).toBe(false);
  });

  it("zooms with two fingers between fit and the maximum", () => {
    const { doc, last } = setup(FIXTURE, 600);
    const fit = last().fit;
    touch(doc.body, "touchstart", [[100, 200], [200, 200]]);
    const move = touch(doc.body, "touchmove", [[50, 200], [250, 200]]);
    expect(move.defaultPrevented).toBe(true);
    expect(Number(zoomOf(doc))).toBeCloseTo(fit * 2);
    touch(doc.body, "touchmove", [[0, 200], [2000, 200]]);
    expect(Number(zoomOf(doc))).toBe(MAX_ZOOM);
    touch(doc.body, "touchmove", [[140, 200], [160, 200]]);
    expect(Number(zoomOf(doc))).toBe(fit);
    touch(doc.body, "touchmove", [[75, 200], [225, 200]]);
    touch(doc.body, "touchend", [[75, 200]]);
    touch(doc.body, "touchend");
    expect(last().scale).toBeCloseTo(fit * 1.5);
  });

  it("leaves one-finger moves to the browser (scrolling, swipes)", () => {
    const { doc } = setup(FIXTURE, 600);
    touch(doc.body, "touchstart", [[100, 200]]);
    expect(touch(doc.body, "touchmove", [[100, 100]]).defaultPrevented).toBe(false);
    touch(doc.body, "touchend");
  });

  it("toggles from the hint's button and keeps a chosen zoom on refit", () => {
    const { zoom, last } = setup(FIXTURE, 600);
    const fit = last().fit;
    zoom.toggle();
    expect(last().scale).toBe(1);
    zoom.refit();
    expect(last()).toEqual({ fit, scale: 1 });
    zoom.toggle();
    expect(last().scale).toBe(fit);
  });

  it("stops listening when destroyed", () => {
    const { doc, zoom, views } = setup(FIXTURE, 600);
    zoom.destroy();
    const before = views.length;
    tap(doc.body, 100, 100);
    now += 100;
    tap(doc.body, 100, 100);
    expect(views.length).toBe(before);
  });
});
