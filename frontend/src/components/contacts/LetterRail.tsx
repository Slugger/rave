"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { useTranslations } from "@/lib/i18n";

/**
 * A–Ö down the side of a list: press or drag over it to jump to the first
 * contact under a letter. Letters with no contacts are dimmed; pressing one
 * lands on the next one that has some.
 *
 * For the keyboard it is a toolbar of buttons with one tab stop: the arrow
 * keys (and Home/End) move between the letters that have contacts, Enter or
 * Space jumps.
 */
export function LetterRail({
  letters,
  present,
  onLetter,
}: {
  letters: string[];
  present: Set<string>;
  onLetter: (letter: string) => void;
}) {
  const t = useTranslations("contacts.rail");
  const ref = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [dragging, setDragging] = useState<string | null>(null);
  // A press has jumped already: the click that follows it does not jump again.
  const pressed = useRef(false);
  const available = letters.filter((l) => present.has(l));
  // The letter that takes the tab stop: the last one focused, else the first with contacts.
  const [focused, setFocused] = useState<string | null>(null);
  const tabStop = focused && present.has(focused) ? focused : (available[0] ?? null);

  const letterAt = (clientY: number): string | null => {
    const el = ref.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const i = Math.floor(((clientY - rect.top) / rect.height) * letters.length);
    const clamped = Math.max(0, Math.min(letters.length - 1, i));
    // Land on this letter or the next one that has contacts.
    for (let j = clamped; j < letters.length; j++) if (present.has(letters[j])) return letters[j];
    for (let j = clamped; j >= 0; j--) if (present.has(letters[j])) return letters[j];
    return null;
  };

  const go = (clientY: number) => {
    const l = letterAt(clientY);
    if (l && l !== dragging) {
      setDragging(l);
      onLetter(l);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    pressed.current = false;
    if (!available.length) return;
    const at = available.indexOf(tabStop ?? "");
    let next: number;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") next = Math.min(available.length - 1, at + 1);
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") next = Math.max(0, at - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = available.length - 1;
    else return;
    e.preventDefault();
    const l = available[next];
    setFocused(l);
    buttons.current.get(l)?.focus();
  };

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-orientation="vertical"
      aria-label={t("label")}
      className="absolute inset-y-1 right-0 z-10 flex w-5 touch-none select-none flex-col items-center justify-between py-1 text-[10px] font-semibold leading-none"
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        // A pointer jumps at once; the keyboard (and a screen reader) through the buttons' clicks.
        pressed.current = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        go(e.clientY);
      }}
      onPointerMove={(e) => {
        if (e.buttons || e.pointerType === "touch") {
          if (dragging !== null || e.buttons) go(e.clientY);
        }
      }}
      onPointerUp={() => setDragging(null)}
      onPointerCancel={() => {
        pressed.current = false;
        setDragging(null);
      }}
      // After the buttons' own click handlers (it bubbles here).
      onClick={() => {
        pressed.current = false;
      }}
    >
      {letters.map((l) => {
        const has = present.has(l);
        return (
          <button
            key={l}
            ref={(el) => {
              if (el) buttons.current.set(l, el);
              else buttons.current.delete(l);
            }}
            type="button"
            tabIndex={l === tabStop ? 0 : -1}
            aria-label={l === "#" ? t("jumpToOther") : t("jumpTo", { letter: l })}
            aria-disabled={has ? undefined : true}
            onFocus={() => has && setFocused(l)}
            onClick={() => {
              if (!pressed.current && has) onLetter(l);
            }}
            className={cn(
              "flex flex-1 cursor-pointer items-center rounded-sm px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring",
              has ? "text-primary" : "text-muted-foreground/40",
              dragging === l && "scale-150 text-foreground",
            )}
          >
            {l}
          </button>
        );
      })}
    </div>
  );
}

/** The big letter in the middle of the list while jumping or scrolling fast. */
export function LetterBubble({ letter }: { letter: string | null }) {
  return (
    <div
      aria-hidden="true"
      data-testid="letter-bubble"
      className={cn(
        "pointer-events-none absolute left-1/2 top-1/2 z-20 flex size-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-2xl bg-primary/90 text-4xl font-bold text-primary-foreground shadow-lg transition-[opacity,transform] duration-200 motion-reduce:transition-none",
        letter ? "scale-100 opacity-100" : "scale-75 opacity-0",
      )}
    >
      {letter}
    </div>
  );
}
