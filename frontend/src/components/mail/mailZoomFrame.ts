/**
 * Fit-to-width, pinch and double-tap zoom for an HTML mail's iframe, driven
 * from Rave's own page.
 *
 * The mail's iframe is sandboxed without `allow-scripts`, so nothing can run
 * inside the mail's document. It does have `allow-same-origin` (for the
 * height measurement that was already there), so Rave reaches into
 * `contentDocument`: it measures the mail, sets CSS `zoom` on the mail's
 * body (or `transform: scale()` where `zoom` is missing) and listens to the
 * document's touch events. Listeners registered from the parent run in the
 * parent's realm, as the existing link-click handler does; the sandbox and
 * the mail's CSP stay as they are.
 *
 * Geometry: the iframe is as tall as the mail and never scrolls vertically
 * (its parent, the scroller, does); the mail's body scrolls sideways when
 * the mail is wider than the pane. The body's own lengths (scrollWidth,
 * offsetHeight, scrollLeft) stay in the mail's unscaled CSS pixels under
 * `zoom` (standardised zoom in Chromium, WebKit) and under a transform, so
 * on screen they are those times the scale.
 */
import {
  anchoredScroll,
  distance,
  doubleTapTarget,
  fitScale,
  isDoubleTap,
  MAIL_ZOOM_EVENT,
  midpoint,
  pinchScale,
  refitScale,
  sameScale,
  startPinch,
  TAP_MOVE_PX,
  TAP_MS,
  type PinchState,
  type Point,
  type Tap,
} from "@/lib/mailZoom";

export interface MailZoomView {
  /** The scale that fits the mail to the pane (1 when it fits as it is). */
  fit: number;
  /** The scale shown now. */
  scale: number;
}

export interface MailZoomController {
  /** Measure the mail again and fit it (keeping a zoom the reader chose). */
  refit(): void;
  /** Between fit and 100 % (or back to fit from a pinch), from the top of what is in view. */
  toggle(): void;
  destroy(): void;
}

/** A content point under a spot of the screen when a zoom began. */
interface Anchor {
  scale: number;
  /** Body's sideways scroll and the spot's x in the iframe's viewport (screen px). */
  left: number;
  x: number;
  /** Scroller's scrollTop, the spot's y from the scroller's top and the iframe's top in the scroller's content. */
  top: number;
  y: number;
  offset: number;
}

export function attachMailZoom({
  iframe,
  doc,
  scroller,
  onChange,
}: {
  iframe: HTMLIFrameElement;
  doc: Document;
  /** The box that scrolls the iframe vertically. */
  scroller: HTMLElement | null;
  onChange: (view: MailZoomView) => void;
}): MailZoomController {
  const body = doc.body;
  const root = doc.documentElement;
  const win = doc.defaultView;
  const css = (win as (Window & typeof globalThis) | null)?.CSS;
  const useZoom = typeof css?.supports === "function" ? css.supports("zoom", "0.5") : "zoom" in body.style;

  let fit = 1;
  let scale = 1;
  // Once a mail was scaled, its height comes from the scaled body; until then
  // the measurement it always had (untouched mails stay exactly as before).
  let scaled = false;
  let lastHeight = 0;
  let lastPane = -1;
  let destroyed = false;
  const cleanups: (() => void)[] = [];

  const listen = (target: EventTarget | null | undefined, type: string, fn: EventListener, opts?: AddEventListenerOptions) => {
    if (!target) return;
    target.addEventListener(type, fn, opts);
    cleanups.push(() => target.removeEventListener(type, fn, opts));
  };

  const apply = (s: number) => {
    const st = body.style;
    if (sameScale(s, 1)) {
      st.removeProperty("zoom");
      st.removeProperty("transform");
      st.removeProperty("transform-origin");
      st.removeProperty("width");
    } else if (useZoom) {
      st.setProperty("zoom", String(s));
    } else {
      // Layout as wide as the pane holds at this scale, then drawn smaller.
      st.setProperty("transform", `scale(${s})`);
      st.setProperty("transform-origin", "0 0");
      st.setProperty("width", `${root.clientWidth / s}px`, "important");
    }
  };

  const setScale = (s: number) => {
    if (!sameScale(s, 1)) scaled = true;
    scale = s;
    apply(s);
  };

  const updateHeight = () => {
    const containerHeight = scroller?.clientHeight ?? 0;
    let height: number;
    if (!scaled) {
      height = Math.max(
        body.scrollHeight,
        body.offsetHeight,
        root.clientHeight,
        root.scrollHeight,
        root.offsetHeight,
        containerHeight,
      );
      if (Math.abs(height - lastHeight) <= 2) return;
    } else {
      // The document's own heights include the iframe's (html has min-height
      // 100 %), so they would never let a zoomed-out mail shrink back.
      height = Math.max(Math.ceil(Math.max(body.scrollHeight, body.offsetHeight) * scale), containerHeight);
      if (Math.abs(height - lastHeight) < 1) return;
    }
    iframe.style.height = `${height}px`;
    lastHeight = height;
  };

  const notify = () => {
    onChange({ fit, scale });
    try {
      const Ev = (win as (Window & typeof globalThis) | null)?.Event ?? Event;
      doc.dispatchEvent(new Ev(MAIL_ZOOM_EVENT));
    } catch {
      // Nothing listens, or the document is gone.
    }
  };

  const refit = () => {
    if (destroyed) return;
    const left = body.scrollLeft * scale;
    apply(1);
    let content = Math.max(body.scrollWidth, root.scrollWidth);
    const pane = root.clientWidth;
    if (content > pane + 1) {
      // Whether the body's end padding is in its scrollWidth depends on what
      // overflows (not for a nested table): measure without it, add it once.
      const pad = parseFloat(win?.getComputedStyle(body).paddingRight ?? "") || 0;
      body.style.setProperty("padding-right", "0px", "important");
      content = Math.max(content, Math.max(body.scrollWidth, root.scrollWidth) + pad);
      body.style.removeProperty("padding-right");
    }
    const nextFit = fitScale(content, pane);
    const next = refitScale(scale, fit, nextFit);
    fit = nextFit;
    lastPane = pane;
    setScale(next);
    body.scrollLeft = left / next;
    updateHeight();
    notify();
  };

  let refitFrame = 0;
  const scheduleRefit = () => {
    if (destroyed || refitFrame) return;
    const raf = win?.requestAnimationFrame?.bind(win) ?? ((cb: FrameRequestCallback) => setTimeout(() => cb(0), 16) as unknown as number);
    refitFrame = raf(() => {
      refitFrame = 0;
      refit();
    });
  };

  // ---- Zooming around a spot -------------------------------------------

  /** The iframe's top from the scroller's visible top (negative once scrolled past). */
  const frameTop = () =>
    scroller ? iframe.getBoundingClientRect().top - scroller.getBoundingClientRect().top : 0;

  /** Remember the content under `p` (a point in the iframe's viewport). */
  const anchorAt = (p: Point): Anchor => {
    const top = frameTop();
    return {
      scale,
      left: body.scrollLeft * scale,
      x: p.x,
      top: scroller?.scrollTop ?? 0,
      y: top + p.y,
      offset: top + (scroller?.scrollTop ?? 0),
    };
  };

  /** Scale to `s` with the anchored content under (x in the iframe, y from the scroller's top). */
  const zoomWith = (a: Anchor, s: number, x: number, y: number) => {
    setScale(s);
    updateHeight();
    body.scrollLeft = anchoredScroll(a.left, a.x, a.scale, s, x) / s;
    if (scroller) scroller.scrollTop = anchoredScroll(a.top, a.y, a.scale, s, y, a.offset);
  };

  // ---- Touch -------------------------------------------------------------

  let pinch: { state: PinchState; anchor: Anchor } | null = null;
  let pending: { scale: number; x: number; y: number } | null = null;
  let pinchFrame = 0;
  let tapStart: Tap | null = null;
  let lastTap: Tap | null = null;

  const points = (e: TouchEvent): Point[] =>
    Array.from(e.touches)
      .slice(0, 2)
      .map((t) => ({ x: t.clientX, y: t.clientY }));

  const flushPinch = () => {
    if (pinchFrame) {
      (win?.cancelAnimationFrame?.bind(win) ?? clearTimeout)(pinchFrame);
      pinchFrame = 0;
    }
    if (pinch && pending) zoomWith(pinch.anchor, pending.scale, pending.x, pending.y);
    pending = null;
  };

  const onStart = ((e: TouchEvent) => {
    const pts = points(e);
    if (e.touches.length === 2) {
      tapStart = null;
      lastTap = null;
      const state = startPinch(scale, pts[0], pts[1]);
      pinch = state ? { state, anchor: anchorAt(midpoint(pts[0], pts[1])) } : null;
      return;
    }
    if (e.touches.length === 1 && !pinch) {
      tapStart = { time: Date.now(), x: pts[0].x, y: pts[0].y };
    } else {
      tapStart = null;
    }
  }) as EventListener;

  const onMove = ((e: TouchEvent) => {
    if (pinch && e.touches.length === 2) {
      // Our zoom instead of the browser's two-finger scroll.
      if (e.cancelable) e.preventDefault();
      const pts = points(e);
      const m = midpoint(pts[0], pts[1]);
      pending = { scale: pinchScale(pinch.state, pts[0], pts[1], fit), x: m.x, y: frameTop() + m.y };
      if (!pinchFrame) {
        const raf = win?.requestAnimationFrame?.bind(win);
        if (raf) {
          pinchFrame = raf(() => {
            pinchFrame = 0;
            if (pinch && pending) zoomWith(pinch.anchor, pending.scale, pending.x, pending.y);
            pending = null;
          });
        } else {
          flushPinch();
        }
      }
      return;
    }
    if (tapStart && e.touches.length === 1) {
      const p = points(e)[0];
      if (distance(tapStart, p) > TAP_MOVE_PX) tapStart = null;
    }
  }) as EventListener;

  const onEnd = ((e: TouchEvent) => {
    if (pinch) {
      if (e.touches.length < 2) {
        flushPinch();
        pinch = null;
        notify();
      }
      tapStart = null;
      return;
    }
    if (!tapStart || e.touches.length > 0) return;
    const now = Date.now();
    const start = tapStart;
    tapStart = null;
    if (now - start.time > TAP_MS) {
      lastTap = null;
      return;
    }
    const tap: Tap = { time: now, x: start.x, y: start.y };
    if (!isDoubleTap(lastTap, tap)) {
      lastTap = tap;
      return;
    }
    lastTap = null;
    const target = doubleTapTarget(scale, fit);
    if (target === null) return;
    // No click (or word selection) from the second tap.
    if (e.cancelable) e.preventDefault();
    const a = anchorAt(tap);
    zoomWith(a, target, tap.x, a.y);
    notify();
  }) as EventListener;

  const onCancel = (() => {
    flushPinch();
    if (pinch) {
      pinch = null;
      notify();
    }
    tapStart = null;
  }) as EventListener;

  listen(doc, "touchstart", onStart, { passive: true });
  listen(doc, "touchmove", onMove, { passive: false });
  listen(doc, "touchend", onEnd, { passive: false });
  listen(doc, "touchcancel", onCancel, { passive: true });

  // No browser pinch-zoom of the page from inside the mail: its own zoom
  // takes the two fingers. Panning stays (touch-action intersects with what
  // ReaderSwipe sets on the root, e.g. pan-y).
  body.style.setProperty("touch-action", "pan-x pan-y");

  // ---- What can change the fit ------------------------------------------

  body.querySelectorAll("img").forEach((img) => {
    if (!img.complete) {
      listen(img, "load", scheduleRefit);
      listen(img, "error", scheduleRefit);
    }
  });
  // The iframe's height is set here too, which also fires resize: only a new
  // width counts.
  listen(win, "resize", () => {
    if (root.clientWidth !== lastPane) scheduleRefit();
  });
  const fonts = (doc as Document & { fonts?: FontFaceSet }).fonts;
  if (fonts) {
    listen(fonts, "loadingdone", scheduleRefit);
    fonts.ready?.then(scheduleRefit, () => {});
  }
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(() => {
      if (destroyed) return;
      if (root.clientWidth !== lastPane) scheduleRefit();
      else updateHeight();
    });
    observer.observe(body);
    cleanups.push(() => observer.disconnect());
  }

  refit();

  return {
    refit,
    toggle() {
      if (destroyed) return;
      const target = doubleTapTarget(scale, fit);
      if (target === null) return;
      const a = anchorAt({ x: 0, y: Math.max(0, -frameTop()) });
      zoomWith(a, target, 0, a.y);
      notify();
    },
    destroy() {
      destroyed = true;
      cleanups.forEach((fn) => fn());
      cleanups.length = 0;
    },
  };
}
