"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface Geometry {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MIN_W = 360;
const MIN_H = 260;

function clamp(g: Geometry): Geometry {
  if (typeof window === "undefined") return g;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(Math.max(g.w, MIN_W), vw - 16);
  const h = Math.min(Math.max(g.h, MIN_H), vh - 16);
  return {
    w,
    h,
    // Keep at least the title bar on screen.
    x: Math.min(Math.max(g.x, 8 - w + 120), vw - 120),
    y: Math.min(Math.max(g.y, 8), vh - 48),
  };
}

function initial(key: string, width: number, height: number): Geometry {
  try {
    const saved = JSON.parse(localStorage.getItem(`rav-window-${key}`) ?? "null");
    if (saved && typeof saved.x === "number") return clamp(saved);
  } catch {
    // Not remembered: use the default place.
  }
  if (typeof window === "undefined") return { x: 0, y: 0, w: width, h: height };
  // Bottom right, as mail programs open new messages.
  return clamp({ x: window.innerWidth - width - 24, y: window.innerHeight - height - 24, w: width, h: height });
}

/**
 * A movable, resizable window on the desktop (a compose window, the event
 * form): drag it by `dragProps` (its title bar), resize it by `resizeHandle`
 * (bottom-right corner). Its place and size are remembered per `key`.
 */
export function useFloatingWindow(key: string, width: number, height: number) {
  const [geo, setGeo] = useState<Geometry>(() => initial(key, width, height));
  const geoRef = useRef(geo);
  useEffect(() => {
    geoRef.current = geo;
  }, [geo]);

  const save = useCallback(() => {
    try {
      localStorage.setItem(`rav-window-${key}`, JSON.stringify(geoRef.current));
    } catch {
      // Not remembered.
    }
    // Other windows with the same key (the event view and the event form)
    // follow, so switching between them keeps the window where it is.
    window.dispatchEvent(new CustomEvent("rav-window-moved", { detail: { key, geo: geoRef.current } }));
  }, [key]);

  useEffect(() => {
    const onMoved = (e: Event) => {
      const { key: k, geo: g } = (e as CustomEvent<{ key: string; geo: Geometry }>).detail;
      if (k === key) setGeo(g);
    };
    window.addEventListener("rav-window-moved", onMoved);
    return () => window.removeEventListener("rav-window-moved", onMoved);
  }, [key]);

  // Stay on screen when the browser window gets smaller.
  useEffect(() => {
    const onResize = () => setGeo((g) => clamp(g));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const track = useCallback(
    (e: React.PointerEvent, apply: (dx: number, dy: number, start: Geometry) => Geometry) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const start = geoRef.current;
      const sx = e.clientX;
      const sy = e.clientY;
      const move = (ev: PointerEvent) => setGeo(clamp(apply(ev.clientX - sx, ev.clientY - sy, start)));
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        document.body.style.userSelect = "";
        save();
      };
      document.body.style.userSelect = "none";
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
    [save],
  );

  const dragProps = {
    onPointerDown: (e: React.PointerEvent) => {
      // Buttons and fields in the title bar keep working.
      if ((e.target as HTMLElement).closest("button, input, select, textarea, a")) return;
      track(e, (dx, dy, s) => ({ ...s, x: s.x + dx, y: s.y + dy }));
    },
    style: { cursor: "move" } as React.CSSProperties,
  };

  const resizeHandle = (
    <div
      aria-hidden
      onPointerDown={(e) => track(e, (dx, dy, s) => ({ ...s, w: s.w + dx, h: s.h + dy }))}
      className="absolute bottom-0 right-0 z-30 size-4 cursor-se-resize"
      style={{
        background:
          "linear-gradient(135deg, transparent 50%, var(--border) 50%, var(--border) 60%, transparent 60%, transparent 75%, var(--border) 75%, var(--border) 85%, transparent 85%)",
      }}
    />
  );

  const style: React.CSSProperties = { left: geo.x, top: geo.y, width: geo.w, height: geo.h };
  return { style, dragProps, resizeHandle };
}
