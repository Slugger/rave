"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLocale, useTranslations } from "@/lib/i18n";

interface Emoji {
  unicode: string;
  /** English and Swedish names and keywords, lower-cased, for search. */
  words: string;
  label: string;
  /** The Swedish name, shown when the app is in Swedish. */
  svLabel?: string;
  group: number;
  order: number;
}

interface CompactEmoji {
  unicode: string;
  hexcode: string;
  label: string;
  group?: number;
  order?: number;
  tags?: string[];
}

const RECENT_KEY = "rav-recent-emoji";
const MAX_RECENT = 24;

/** Groups shown as tabs (2 = skin-tone components, left out). */
type GroupKey = "smileys" | "people" | "animals" | "food" | "travel" | "activities" | "objects" | "symbols" | "flags";
const GROUPS: { id: number; icon: string; title: GroupKey }[] = [
  { id: 0, icon: "😀", title: "smileys" },
  { id: 1, icon: "👋", title: "people" },
  { id: 3, icon: "🐻", title: "animals" },
  { id: 4, icon: "🍎", title: "food" },
  { id: 5, icon: "✈️", title: "travel" },
  { id: 6, icon: "⚽", title: "activities" },
  { id: 7, icon: "💡", title: "objects" },
  { id: 8, icon: "❤️", title: "symbols" },
  { id: 9, icon: "🏳️", title: "flags" },
];

let loaded: Promise<Emoji[]> | null = null;

/** The emoji list, fetched on first use (English + Swedish names). */
function loadEmojis(): Promise<Emoji[]> {
  loaded ??= Promise.all([
    import("emojibase-data/en/compact.json").then((m) => m.default as CompactEmoji[]),
    import("emojibase-data/sv/compact.json").then((m) => m.default as CompactEmoji[]),
  ]).then(([en, sv]) => {
    const svByHex = new Map(sv.map((e) => [e.hexcode, e]));
    return en
      .filter((e) => e.group !== undefined && e.group !== 2)
      .map((e) => {
        const s = svByHex.get(e.hexcode);
        return {
          unicode: e.unicode,
          label: e.label,
          svLabel: s?.label,
          group: e.group!,
          order: e.order ?? 0,
          words: [e.label, ...(e.tags ?? []), s?.label ?? "", ...(s?.tags ?? [])].join(" ").toLowerCase(),
        };
      })
      .sort((a, b) => a.order - b.order);
  });
  return loaded;
}

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function rememberRecent(emoji: string): void {
  try {
    const next = [emoji, ...readRecent().filter((e) => e !== emoji)].slice(0, MAX_RECENT);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // not remembered
  }
}

/** The picker's size: at most this wide and tall, less on a small screen. */
const PICKER_WIDTH = 320;
const PICKER_HEIGHT = 380;
/** Space kept to the window's edges. */
const EDGE = 8;

/** The visible part of the window (the on-screen keyboard of a phone shrinks it). */
function viewportBox(): { left: number; top: number; width: number; height: number } {
  const vv = typeof window !== "undefined" ? window.visualViewport : null;
  if (vv) return { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height };
  return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
}

/**
 * Where the picker goes for an anchor: below it, or above when there is more room there
 * (always above with `prefer: "above"` unless that has too little room), kept inside the
 * visible window; its height shrinks to the room there is.
 */
export function placePicker(
  anchor: { left: number; top: number; bottom: number },
  view: { left: number; top: number; width: number; height: number },
  prefer: "above" | "below" = "below",
): { left: number; top: number; width: number; height: number } {
  const width = Math.min(PICKER_WIDTH, view.width - 2 * EDGE);
  const roomBelow = view.top + view.height - EDGE - (anchor.bottom + 4);
  const roomAbove = anchor.top - 4 - (view.top + EDGE);
  const want = PICKER_HEIGHT;
  const above = prefer === "above" ? roomAbove >= Math.min(want, 200) || roomAbove >= roomBelow : roomBelow < want && roomAbove > roomBelow;
  const height = Math.max(160, Math.min(want, above ? roomAbove : roomBelow));
  const top = above ? Math.max(view.top + EDGE, anchor.top - 4 - height) : Math.min(anchor.bottom + 4, view.top + view.height - EDGE - height);
  const left = Math.max(view.left + EDGE, Math.min(anchor.left, view.left + view.width - width - EDGE));
  return { left, top, width, height };
}

/**
 * An emoji picker: search (English or Swedish), and every emoji in one
 * scrolling list by group (recently used first), with a tab per group that
 * jumps to it. Everything uses mousedown + preventDefault so the editor keeps
 * its selection and the emoji goes where the cursor was.
 */
export function EmojiPicker({
  onPick,
  onClose,
  anchor,
  prefer = "below",
}: {
  onPick: (emoji: string) => void;
  onClose: () => void;
  /** The button it opens from; the picker floats next to it, inside the window. */
  anchor: React.RefObject<HTMLElement | null>;
  /** Which side of the button it goes when both have room (a chat composer at the bottom: above). */
  prefer?: "above" | "below";
}) {
  const t = useTranslations("compose.emoji");
  const tc = useTranslations("common");
  const locale = useLocale();
  const labelOf = (e: Emoji) => (locale === "sv" && e.svLabel ? e.svLabel : e.label);
  const [emojis, setEmojis] = useState<Emoji[] | null>(null);
  const [query, setQuery] = useState("");
  const [recent] = useState<string[]>(readRecent);
  const [group, setGroup] = useState<number>(recent.length > 0 ? -1 : 0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  // Fixed to the viewport (portaled): the toolbar scrolls sideways and would clip it.
  useLayoutEffect(() => {
    const place = () => {
      if (!anchor.current) return;
      setPos(placePicker(anchor.current.getBoundingClientRect(), viewportBox(), prefer));
    };
    place();
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
    };
  }, [anchor, prefer]);

  useEffect(() => {
    let cancelled = false;
    void loadEmojis().then((list) => {
      if (!cancelled) setEmojis(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (rootRef.current && !rootRef.current.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose, anchor]);

  const found = useMemo(() => {
    if (!emojis) return [];
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const words = q.split(/\s+/);
    return emojis.filter((e) => words.every((w) => e.words.includes(w))).slice(0, 200);
  }, [emojis, query]);

  /** Every group's emoji, recently used first. */
  const sections = useMemo(() => {
    if (!emojis) return [];
    const out: { id: number; title: string; list: Emoji[] }[] = [];
    if (recent.length > 0) {
      out.push({
        id: -1,
        title: t("recent"),
        list: recent.map((u) => emojis.find((e) => e.unicode === u) ?? { unicode: u, label: u, words: "", group: -1, order: 0 }),
      });
    }
    for (const g of GROUPS) out.push({ id: g.id, title: t(`groups.${g.title}`), list: emojis.filter((e) => e.group === g.id) });
    return out;
  }, [emojis, recent, t]);

  const pick = (emoji: string) => {
    rememberRecent(emoji);
    onPick(emoji);
  };

  /** Scroll the list to a group's heading. */
  const jump = (id: number) => {
    setGroup(id);
    const el = listRef.current?.querySelector<HTMLElement>(`[data-emoji-group="${id}"]`);
    if (el && listRef.current) listRef.current.scrollTop = el.offsetTop - listRef.current.offsetTop;
  };

  /** The tab follows the group in view while scrolling. */
  const onScroll = () => {
    const box = listRef.current;
    if (!box) return;
    let current = sections[0]?.id ?? 0;
    for (const el of box.querySelectorAll<HTMLElement>("[data-emoji-group]")) {
      if (el.offsetTop - box.offsetTop <= box.scrollTop + 4) current = Number(el.dataset.emojiGroup);
    }
    if (current !== group) setGroup(current);
  };

  const button = (e: Emoji) => (
    <button
      key={e.unicode}
      type="button"
      title={labelOf(e)}
      aria-label={labelOf(e)}
      onMouseDown={(ev) => {
        ev.preventDefault();
        pick(e.unicode);
      }}
      className="flex aspect-square w-full items-center justify-center rounded text-xl leading-none hover:bg-accent"
    >
      {e.unicode}
    </button>
  );

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-label={t("label")}
      data-testid="emoji-picker"
      style={pos ? { left: pos.left, top: pos.top, width: pos.width, height: pos.height } : { visibility: "hidden" }}
      className="fixed z-[80] flex flex-col overflow-hidden rounded-lg border border-border bg-popover shadow-lg"
    >
      <div className="shrink-0 p-2">
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && found[0]) {
              e.preventDefault();
              pick(found[0].unicode);
            }
          }}
          placeholder={t("search")}
          aria-label={t("searchLabel")}
          className="w-full rounded border border-input bg-background px-2 py-1 text-sm outline-none focus:border-ring focus:ring-1 focus:ring-ring/50"
        />
      </div>
      {!query && (
        <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border px-1.5 pb-1">
          {recent.length > 0 && (
            <button
              type="button"
              title={t("recent")}
              onMouseDown={(e) => {
                e.preventDefault();
                jump(-1);
              }}
              className={cn("shrink-0 rounded p-1 text-muted-foreground hover:bg-accent", group === -1 && "bg-accent text-foreground")}
            >
              <Clock className="size-4" />
            </button>
          )}
          {GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              title={t(`groups.${g.title}`)}
              onMouseDown={(e) => {
                e.preventDefault();
                jump(g.id);
              }}
              className={cn("shrink-0 rounded p-1 text-base leading-none hover:bg-accent", group === g.id && "bg-accent")}
            >
              {g.icon}
            </button>
          ))}
        </div>
      )}
      <div ref={listRef} onScroll={query ? undefined : onScroll} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5" data-testid="emoji-list">
        {!emojis && <p className="p-2 text-xs text-muted-foreground">{tc("loading")}</p>}
        {emojis && query && found.length === 0 && <p className="p-2 text-xs text-muted-foreground">{t("noneFound")}</p>}
        {query ? (
          <div className="grid grid-cols-8 gap-0.5">{found.map(button)}</div>
        ) : (
          sections.map((sec) => (
            <section key={sec.id} data-emoji-group={sec.id} className="[content-visibility:auto] [contain-intrinsic-size:auto_200px]">
              <h3 className="sticky top-0 z-[1] bg-popover px-1 py-1 text-[11px] font-medium text-muted-foreground">{sec.title}</h3>
              <div className="grid grid-cols-8 gap-0.5">{sec.list.map(button)}</div>
            </section>
          ))
        )}
      </div>
    </div>,
    document.body,
  );
}
