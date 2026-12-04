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

/**
 * A small emoji picker: search (English or Swedish), recent ones, and a tab per
 * group. Everything uses mousedown + preventDefault so the editor keeps its
 * selection and the emoji goes where the cursor was.
 */
export function EmojiPicker({
  onPick,
  onClose,
  anchor,
}: {
  onPick: (emoji: string) => void;
  onClose: () => void;
  /** The button it opens from; the picker floats below it (above when there is no room). */
  anchor: React.RefObject<HTMLElement | null>;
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
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Fixed to the viewport (portaled): the toolbar scrolls sideways and would clip it.
  useLayoutEffect(() => {
    const place = () => {
      if (!anchor.current) return;
      const r = anchor.current.getBoundingClientRect();
      const width = 288;
      const height = 340;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      const below = r.bottom + 4;
      const top = below + height > window.innerHeight - 8 ? Math.max(8, r.top - height - 4) : below;
      setPos({ left, top });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);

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

  const shown = useMemo(() => {
    if (!emojis) return [];
    const q = query.trim().toLowerCase();
    if (q) {
      const words = q.split(/\s+/);
      return emojis.filter((e) => words.every((w) => e.words.includes(w))).slice(0, 160);
    }
    if (group === -1) return recent.map((u) => emojis.find((e) => e.unicode === u) ?? { unicode: u, label: u, words: "", group: -1, order: 0 });
    return emojis.filter((e) => e.group === group);
  }, [emojis, query, group, recent]);

  const pick = (emoji: string) => {
    rememberRecent(emoji);
    onPick(emoji);
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-label={t("label")}
      style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
      className="fixed z-[80] flex w-72 flex-col rounded-lg border border-border bg-popover shadow-lg"
    >
      <div className="p-2">
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && shown[0]) {
              e.preventDefault();
              pick(shown[0].unicode);
            }
          }}
          placeholder={t("search")}
          aria-label={t("searchLabel")}
          className="w-full rounded border border-input bg-background px-2 py-1 text-sm outline-none focus:border-ring focus:ring-1 focus:ring-ring/50"
        />
      </div>
      {!query && (
        <div className="flex items-center gap-0.5 border-b border-border px-1.5 pb-1">
          {recent.length > 0 && (
            <button
              type="button"
              title={t("recent")}
              onMouseDown={(e) => {
                e.preventDefault();
                setGroup(-1);
              }}
              className={cn("rounded p-1 text-muted-foreground hover:bg-accent", group === -1 && "bg-accent text-foreground")}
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
                setGroup(g.id);
              }}
              className={cn("rounded p-1 text-base leading-none hover:bg-accent", group === g.id && "bg-accent")}
            >
              {g.icon}
            </button>
          ))}
        </div>
      )}
      <div className="grid h-56 grid-cols-8 content-start gap-0.5 overflow-y-auto p-1.5">
        {!emojis && <p className="col-span-8 p-2 text-xs text-muted-foreground">{tc("loading")}</p>}
        {emojis && shown.length === 0 && <p className="col-span-8 p-2 text-xs text-muted-foreground">{t("noneFound")}</p>}
        {shown.map((e) => (
          <button
            key={e.unicode}
            type="button"
            title={labelOf(e)}
            aria-label={labelOf(e)}
            onMouseDown={(ev) => {
              ev.preventDefault();
              pick(e.unicode);
            }}
            className="flex size-8 items-center justify-center rounded text-xl leading-none hover:bg-accent"
          >
            {e.unicode}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
