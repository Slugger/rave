"use client";

import { useEffect, type RefObject } from "react";

/**
 * A small drop-down menu of buttons: when it opens, its first item takes the
 * focus (so a menu opened by a shortcut is used from the keyboard), the arrow
 * keys move between its items, and Escape closes it.
 */
export function useMenuKeyboard(ref: RefObject<HTMLElement | null>, open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const items = () =>
      Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("[data-menu-item]") ?? []).filter((b) => !b.disabled);
    // After the menu has rendered.
    const raf = requestAnimationFrame(() => items()[0]?.focus());
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const list = items();
      if (list.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      const i = list.indexOf(document.activeElement as HTMLButtonElement);
      const next = e.key === "ArrowDown" ? (i + 1) % list.length : (i <= 0 ? list.length : i) - 1;
      list[next]?.focus();
    }
    document.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [ref, open, close]);
}
