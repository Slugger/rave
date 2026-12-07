/**
 * Zoom of an HTML mail in the reading pane: fit-to-width for mails built
 * wider than the pane (fixed 600 px newsletter tables on a phone) and the
 * pinch / double-tap state. Pure functions; the DOM side is in
 * components/mail/mailZoomFrame.ts.
 *
 * Scales are relative to the mail's own CSS pixels: 1 = 100 %, 0.6 = the
 * mail drawn at 60 % so a 650 px layout fits a 390 px pane.
 */

/** Never shrink a mail further than this; wider mails scroll sideways at it. */
export const MIN_FIT_SCALE = 0.5;
/** Pinching in stops here (and at the fit scale going out). */
export const MAX_ZOOM = 2;
/** Scales this close count as the same (rounding of measured widths). */
const SAME = 0.005;

/**
 * The scale that makes content `contentWidth` wide fit a pane `paneWidth`
 * wide: 1 when it already fits (1 px slack for rounding), never below `min`.
 * Rounded down so the scaled mail never ends up a fraction too wide.
 */
export function fitScale(contentWidth: number, paneWidth: number, min = MIN_FIT_SCALE): number {
  if (!(contentWidth > 0) || !(paneWidth > 0)) return 1;
  if (contentWidth <= paneWidth + 1) return 1;
  return Math.max(min, Math.floor((paneWidth / contentWidth) * 1000) / 1000);
}

/** A scale kept between the fit scale and the most zoom allowed. */
export function clampZoom(scale: number, fit: number, max = MAX_ZOOM): number {
  if (!Number.isFinite(scale)) return fit;
  return Math.min(Math.max(scale, fit), Math.max(fit, max));
}

export function sameScale(a: number, b: number): boolean {
  return Math.abs(a - b) < SAME;
}

export interface Point {
  x: number;
  y: number;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * The scroll offset that keeps a point of the content under the same spot
 * of the screen when the scale changes. `scroll0` is the scroll offset and
 * `at0` the spot (from the scroll box's visible edge) at scale `s0`; `at1` is
 * where that content point should be at scale `s1` (the fingers may have
 * moved). `offset` is where the scaled content starts inside the scroll box
 * (the mail's iframe below the hint row). Not clamped: the browser does that.
 */
export function anchoredScroll(scroll0: number, at0: number, s0: number, s1: number, at1: number, offset = 0): number {
  const unscaled = (scroll0 + at0 - offset) / s0;
  return offset + unscaled * s1 - at1;
}

/** A pinch in progress: the scale and finger distance when it began. */
export interface PinchState {
  startScale: number;
  startDistance: number;
}

export function startPinch(scale: number, a: Point, b: Point): PinchState | null {
  const d = distance(a, b);
  // Fingers on top of each other give no usable ratio.
  return d < 8 ? null : { startScale: scale, startDistance: d };
}

/** The scale for the fingers' current distance, kept within fit … max. */
export function pinchScale(state: PinchState, a: Point, b: Point, fit: number, max = MAX_ZOOM): number {
  return clampZoom((state.startScale * distance(a, b)) / state.startDistance, fit, max);
}

export interface Tap {
  time: number;
  x: number;
  y: number;
}

/** Most time between two taps of a double tap (ms) and how far apart they may be (px). */
export const DOUBLE_TAP_MS = 300;
export const DOUBLE_TAP_PX = 30;
/** A touch that moves further or lasts longer is not a tap. */
export const TAP_MOVE_PX = 10;
export const TAP_MS = 350;

export function isDoubleTap(previous: Tap | null, tap: Tap): boolean {
  if (!previous) return false;
  const dt = tap.time - previous.time;
  return dt >= 0 && dt <= DOUBLE_TAP_MS && distance(previous, tap) <= DOUBLE_TAP_PX;
}

/**
 * Where a double tap takes the zoom: back to fit from anything else, from
 * fit to 100 % for a mail that was shrunk; null (nothing to do) for a mail
 * that fits and is shown at 100 %.
 */
export function doubleTapTarget(scale: number, fit: number): number | null {
  if (!sameScale(scale, fit)) return fit;
  if (fit < 1 && !sameScale(fit, 1)) return 1;
  return null;
}

/**
 * The next scale when the fit is measured again (the pane was resized,
 * images or fonts loaded): a mail shown at fit stays at fit, a zoom the
 * reader chose is kept within the new limits.
 */
export function refitScale(scale: number, oldFit: number, newFit: number): number {
  return sameScale(scale, oldFit) ? newFit : clampZoom(scale, newFit);
}

/**
 * Sent on the mail's document after its zoom changed (it may now scroll
 * sideways, or no longer), for whoever sets touch-action on it (ReaderSwipe).
 */
export const MAIL_ZOOM_EVENT = "rave-mail-zoom";
