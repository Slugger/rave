"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useReducedMotion } from "framer-motion";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useMobileNav } from "@/hooks/useMobileNav";
import { useUiStore } from "@/stores/useUiStore";
import { useSwipeGesture } from "@/hooks/useSwipeGesture";
import { useReaderNavigation } from "@/hooks/useReaderNavigation";
import {
  DEFAULT_READER_SWIPE_LEFT,
  DEFAULT_READER_SWIPE_RIGHT,
  parseReaderSwipeAction,
  READER_SWIPE_ACTION_LABELS,
  swipeSidesFreeOfScrolling,
  swipeThreshold,
  type ReaderSwipeAction,
  type ScrollBox,
} from "@/lib/swipe";
import { cn } from "@/lib/utils";
import { MAIL_ZOOM_EVENT } from "@/lib/mailZoom";
import { useTranslations } from "@/lib/i18n";

/** How long the message takes to slide out, come in or spring back (ms). */
const SETTLE_MS = 200;
/** The message follows the finger this much (a hint, not a drag of the page). */
const FOLLOW = 0.4;

/**
 * Horizontally scrollable boxes under a touch, from the touched node up to its
 * document (a wide HTML mail scrolls inside the mail's iframe). Nodes of the
 * iframe come from another realm, so no `instanceof` here.
 */

/** pan-y on the mail's document, unless its body (or page) scrolls sideways. */
function updateFrameTouchAction(doc: Document) {
  const wide = scrollBoxesAt(doc.body).length > 0;
  doc.documentElement.style.touchAction = wide ? "" : "pan-y pinch-zoom";
}

export function scrollBoxesAt(target: EventTarget | null, stopAt?: Node | null): ScrollBox[] {
  const boxes: ScrollBox[] = [];
  let node = (target as Node | null)?.nodeType ? (target as Node) : null;
  while (node && node !== stopAt) {
    if (node.nodeType === 1) {
      const el = node as Element;
      const doc = el.ownerDocument;
      const overflowX = doc.defaultView?.getComputedStyle(el).overflowX;
      const scrollable = el === doc.scrollingElement || overflowX === "auto" || overflowX === "scroll";
      if (scrollable && el.scrollWidth > el.clientWidth + 1) boxes.push(el);
    }
    node = node.parentNode;
  }
  return boxes;
}

/** Whether the page is pinch-zoomed in. */
function useVisualViewportZoomed(): boolean {
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setZoomed(vv.scale > 1.01);
    vv.addEventListener("resize", update);
    return () => vv.removeEventListener("resize", update);
  }, []);
  return zoomed;
}

/**
 * Swiping an opened message on a phone: the actions set for each side in
 * Settings (back to the list, previous or next message in the list's order).
 * The message follows the finger a little, with the action named at the side;
 * past the threshold it slides out and the other message comes in. Touches on
 * the mail body arrive in its iframe's document, so they are listened to there
 * as well; wide mails that scroll sideways keep scrolling until their edge.
 */
export function ReaderSwipe({
  enabled,
  right,
  left,
  reducedMotion,
  onBack,
  children,
}: {
  enabled: boolean;
  right: ReaderSwipeAction;
  left: ReaderSwipeAction;
  reducedMotion: boolean;
  onBack: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const t = useTranslations("reader.swipe");
  const nav = useReaderNavigation();
  const [frameDoc, setFrameDoc] = useState<Document | null>(null);
  // After letting go: "out" slides the message away, "in" brings the next one in.
  const [settle, setSettle] = useState<{ offset: string; animate: boolean } | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  // The mail body's iframe: found again when it remounts, and its document
  // again on every load (a srcdoc iframe gets a new document each time).
  useEffect(() => {
    const root = ref.current;
    if (!root || !enabled) return;
    let frame: HTMLIFrameElement | null = null;
    const onLoad = () => setFrameDoc(frame?.contentDocument ?? null);
    const scan = () => {
      const found = root.querySelector("iframe");
      if (found === frame) return;
      frame?.removeEventListener("load", onLoad);
      frame = found;
      frame?.addEventListener("load", onLoad);
      setFrameDoc(frame?.contentDocument?.readyState === "complete" ? frame.contentDocument : null);
    };
    scan();
    const observer = new MutationObserver(scan);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      frame?.removeEventListener("load", onLoad);
      setFrameDoc(null);
    };
  }, [enabled]);

  // touch-action: pan-y keeps Chrome from starting a scroll on a sideways
  // drag (it would then send the touches late and uncancellable). Not while
  // zoomed in, where a sideways drag has to pan the page, and not on a mail
  // that scrolls sideways, which needs pan-x.
  const zoomed = useVisualViewportZoomed();
  useEffect(() => {
    if (!frameDoc) return;
    const update = () => updateFrameTouchAction(frameDoc);
    update();
    // Images can make a mail wider after it loaded.
    frameDoc.addEventListener("load", update, true);
    frameDoc.addEventListener("touchend", update, { passive: true });
    // So does zooming it (pinch, double tap, fit to width).
    frameDoc.addEventListener(MAIL_ZOOM_EVENT, update);
    return () => {
      frameDoc.removeEventListener("load", update, true);
      frameDoc.removeEventListener("touchend", update);
      frameDoc.removeEventListener(MAIL_ZOOM_EVENT, update);
    };
  }, [frameDoc]);

  const actionFor = useCallback((side: "right" | "left") => (side === "right" ? right : left), [right, left]);
  const possible = (action: ReaderSwipeAction) =>
    action === "back" || (action === "previous" && !!nav.previous) || (action === "next" && !!nav.next);

  const commit = useCallback(
    (side: "right" | "left") => {
      const action = actionFor(side);
      if (action === "back") {
        onBack();
        return;
      }
      const target = action === "next" ? nav.next : action === "previous" ? nav.previous : null;
      if (!target) return;
      if (reducedMotion) {
        nav.open(target);
        return;
      }
      const out = side === "right" ? "100%" : "-100%";
      const from = side === "right" ? "-100%" : "100%";
      setSettle({ offset: out, animate: true });
      timers.current.push(
        setTimeout(() => {
          nav.open(target);
          setSettle({ offset: from, animate: false });
          timers.current.push(setTimeout(() => setSettle({ offset: "0px", animate: true }), 20));
          timers.current.push(setTimeout(() => setSettle(null), 20 + SETTLE_MS));
        }, SETTLE_MS),
      );
    },
    [actionFor, nav, onBack, reducedMotion],
  );

  const sidesAt = useCallback(
    (target: EventTarget | null) => swipeSidesFreeOfScrolling(scrollBoxesAt(target, ref.current?.parentNode)),
    [],
  );

  const gesture = useSwipeGesture(ref, {
    enabled,
    canSwipeRight: right !== "none",
    canSwipeLeft: left !== "none",
    canCommitRight: possible(right),
    canCommitLeft: possible(left),
    sidesAt,
    frameDoc,
    onCommit: commit,
  });

  // A new message while the old one is still out of view: no flash in between.
  useLayoutEffect(() => {
    if (!enabled) setSettle(null); // eslint-disable-line react-hooks/set-state-in-effect -- leaving the reading view
  }, [enabled]);

  // The reading view is as wide as the phone's screen.
  const width = typeof window === "undefined" ? 400 : window.innerWidth;
  const side = gesture.dx > 0 ? "right" : gesture.dx < 0 ? "left" : null;
  const action = side ? actionFor(side) : null;
  const progress = Math.min(1, Math.abs(gesture.dx) / swipeThreshold(width));
  const label =
    action && !possible(action)
      ? action === "next"
        ? t("lastMessage")
        : t("firstMessage")
      : action
        ? READER_SWIPE_ACTION_LABELS[action]
        : "";
  const Icon = side === "right" ? ChevronLeft : ChevronRight;

  const transform = gesture.dragging
    ? `translateX(${gesture.dx * FOLLOW}px)`
    : settle
      ? `translateX(${settle.offset})`
      : undefined;
  const transition =
    gesture.dragging || reducedMotion || (settle && !settle.animate) ? "none" : `transform ${SETTLE_MS}ms ease-out`;

  return (
    <div
      ref={ref}
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ touchAction: enabled && !zoomed ? "pan-y pinch-zoom" : undefined }}
    >
      {gesture.dragging && action && (
        <div
          aria-hidden
          data-testid="reader-swipe-hint"
          data-armed={gesture.armed ? "true" : "false"}
          className={cn(
            "pointer-events-none absolute top-1/2 z-10 flex -translate-y-1/2 items-center gap-1 rounded-full px-3 py-2 text-sm font-medium shadow-md",
            side === "right" ? "left-3" : "right-3 flex-row-reverse",
            gesture.armed ? "bg-primary text-primary-foreground" : "bg-popover text-muted-foreground",
          )}
          style={{ opacity: 0.35 + 0.65 * progress }}
        >
          <Icon className="size-4 shrink-0" />
          <span>{label}</span>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col" style={{ transform, transition }}>
        {children}
      </div>
    </div>
  );
}

/** ReaderSwipe for the phone's reading view, with the user's settings. */
export function PhoneReaderSwipe({ active, children }: { active: boolean; children: React.ReactNode }) {
  const { data: prefs } = useDisplayPreferences();
  const { goBack } = useMobileNav();
  const animationsOff = useUiStore((s) => s.effectiveAnimationMode === "off");
  const prefersReducedMotion = useReducedMotion();
  return (
    <ReaderSwipe
      enabled={active}
      right={parseReaderSwipeAction(prefs?.reader_swipe_right, DEFAULT_READER_SWIPE_RIGHT)}
      left={parseReaderSwipeAction(prefs?.reader_swipe_left, DEFAULT_READER_SWIPE_LEFT)}
      reducedMotion={!!prefersReducedMotion || animationsOff}
      onBack={goBack}
    >
      {children}
    </ReaderSwipe>
  );
}
