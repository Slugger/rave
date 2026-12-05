"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

/** Where the open cards are remembered, per device. */
export const CARDS_STORAGE_KEY = "rave.accounts.cards";

/** A card as the open/closed rules see it. */
export interface CardInfo {
  key: string;
  /** Its current problem in words (fetch error, sign-in needed), or null. */
  error: string | null;
}

interface Stored {
  /** Cards opened or closed by hand (and opened by the rules below). */
  open: Record<string, boolean>;
  /** The problem each card was last opened for, so the same one opens it only once. */
  errors: Record<string, string>;
  /** The cards seen on this device; a card not among them is new. Null: never seen. */
  known: string[] | null;
}

function load(): Stored {
  try {
    const raw = localStorage.getItem(CARDS_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Stored>) : null;
    if (parsed && typeof parsed === "object") {
      return { open: parsed.open ?? {}, errors: parsed.errors ?? {}, known: Array.isArray(parsed.known) ? parsed.known : null };
    }
  } catch {
    // Private window, blocked storage: nothing remembered.
  }
  return { open: {}, errors: {}, known: null };
}

function save(s: Stored) {
  try {
    localStorage.setItem(CARDS_STORAGE_KEY, JSON.stringify(s));
  } catch {
    // Not remembered; the page still works.
  }
}

/**
 * Which account cards are open:
 *
 * - with two cards or fewer, all are open (closing one lasts for this visit);
 * - with more, each is closed unless opened, and that is remembered on this device;
 * - a card opens by itself once for a new problem (not again for the same
 *   one), when it is new (a just-added account, also after a provider's
 *   sign-in), and when `openCard` asks (a search result, the OAuth return).
 *
 * `ready`: the list is complete (everything loaded), so a missing card is
 * really gone and a new one really new.
 */
/** The rules applied to the remembered state: new cards and new problems open. */
function apply(prev: Stored, cards: CardInfo[]): Stored {
  const next: Stored = { open: { ...prev.open }, errors: { ...prev.errors }, known: prev.known };
  let changed = false;
  const keys = cards.map((c) => c.key);
  if (prev.known) {
    for (const k of keys) {
      if (!prev.known.includes(k)) {
        next.open[k] = true;
        changed = true;
      }
    }
  }
  if (!prev.known || prev.known.length !== keys.length || prev.known.some((k, i) => k !== keys[i])) {
    next.known = keys;
    changed = true;
  }
  for (const c of cards) {
    if (c.error && prev.errors[c.key] !== c.error) {
      next.open[c.key] = true;
      next.errors[c.key] = c.error;
      changed = true;
    } else if (!c.error && prev.errors[c.key] !== undefined) {
      // Solved: the next problem opens it again.
      delete next.errors[c.key];
      changed = true;
    }
  }
  return changed ? next : prev;
}

export function useCardsOpen(cards: CardInfo[], ready: boolean) {
  const [stored, setStored] = useState<Stored>(load);
  // Two cards or fewer: open unless closed during this visit.
  const [closedNow, setClosedNow] = useState<Record<string, boolean>>({});
  const few = cards.length <= 2;
  // The cards' keys and problems, applied once each time they change (during
  // render, so the right cards are open on the first paint).
  const signature = cards.map((c) => `${c.key}\u0000${c.error ?? ""}`).join("\u0001");
  const [applied, setApplied] = useState<string | null>(null);
  if (ready && applied !== signature) {
    setApplied(signature);
    const next = apply(stored, cards);
    if (next !== stored) setStored(next);
  }

  // Remember on this device.
  useEffect(() => save(stored), [stored]);

  const isOpen = useCallback(
    (key: string) => (few ? !closedNow[key] : (stored.open[key] ?? false)),
    [few, closedNow, stored],
  );

  const setOpen = useCallback((key: string, open: boolean) => {
    setClosedNow((c) => ({ ...c, [key]: !open }));
    setStored((prev) => ((prev.open[key] ?? false) === open ? prev : { ...prev, open: { ...prev.open, [key]: open } }));
  }, []);

  return useMemo(
    () => ({
      isOpen,
      toggle: (key: string) => setOpen(key, !isOpen(key)),
      openCard: (key: string) => setOpen(key, true),
    }),
    [isOpen, setOpen],
  );
}
