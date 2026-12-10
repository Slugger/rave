"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { SmilePlus } from "lucide-react";
import { allowedReactions, reactionAllowed, reactorNames } from "@/lib/chatActions";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { ChatMessage, ChatReaction, RoomFeatures } from "@/types/chat";
import { chatAvatarUrl } from "./ChatAvatar";

const EmojiPicker = dynamic(() => import("@/components/mail/EmojiPicker").then((m) => m.EmojiPicker), { ssr: false });

/** A custom emoji's picture, or the emoji itself. */
export function ReactionKey({ r, className }: { r: Pick<ChatReaction, "key" | "image" | "shortcode">; className?: string }) {
  const src = chatAvatarUrl(r.image, 48);
  // eslint-disable-next-line @next/next/no-img-element -- served by the API, not a static asset
  if (src) return <img src={src} alt={r.shortcode ?? ""} className={cn("inline-block size-4 object-contain", className)} draggable={false} />;
  return <span className={className}>{r.key}</span>;
}

/**
 * The emoji to react with: the mail composer's picker (recently used first), or where the
 * network takes only some reactions, just those.
 */
export function ReactionPicker({
  features,
  anchor,
  onPick,
  onClose,
}: {
  features: RoomFeatures | null | undefined;
  anchor: RefObject<HTMLElement | null>;
  onPick: (key: string) => void;
  onClose: () => void;
}) {
  const allowed = allowedReactions(features);
  if (!allowed) return <EmojiPicker anchor={anchor} prefer="above" onPick={onPick} onClose={onClose} />;
  return <AllowedReactions keys={allowed} anchor={anchor} onPick={onPick} onClose={onClose} />;
}

function AllowedReactions({
  keys,
  anchor,
  onPick,
  onClose,
}: {
  keys: string[];
  anchor: RefObject<HTMLElement | null>;
  onPick: (key: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("chat");
  const root = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.min(8, keys.length) * 36 + 12;
      setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), top: Math.max(8, r.top - 52) });
    };
    place();
  }, [anchor, keys.length]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const onDown = (e: MouseEvent) => {
      const el = e.target as Node;
      if (!root.current?.contains(el) && !anchor.current?.contains(el)) onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [onClose, anchor]);
  if (!pos || typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={root}
      role="menu"
      aria-label={t("addReaction")}
      data-testid="chat-allowed-reactions"
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-[70] flex max-w-[calc(100vw-1rem)] flex-wrap gap-0.5 rounded-xl border border-border bg-popover p-1.5 shadow-lg"
    >
      {keys.map((k) => (
        <button
          key={k}
          type="button"
          role="menuitem"
          onClick={() => onPick(k)}
          className="flex size-8 items-center justify-center rounded-lg text-lg hover:bg-accent"
        >
          {k}
        </button>
      ))}
    </div>,
    document.body,
  );
}

/** One reaction: its emoji and count; the user's own outlined in the accent colour; who reacted on hover. */
function ReactionChip({ r, onToggle, canToggle }: { r: ChatReaction; onToggle: () => void; canToggle: boolean }) {
  const t = useTranslations("chat");
  const { names, others } = reactorNames(r, t("you"));
  const who = others > 0 ? t("reactedByMore", { names: names.join(", "), count: others }) : names.join(", ");
  const what = r.shortcode ?? r.key;
  const label = t("reactedWith", { names: who, emoji: what });
  return (
    <span className="group/chip relative">
      <button
        type="button"
        onClick={onToggle}
        disabled={!canToggle}
        aria-pressed={r.own}
        aria-label={label}
        data-testid="chat-reaction"
        data-key={r.key}
        data-own={r.own}
        className={cn(
          "flex h-6 items-center gap-1 rounded-full border px-2 text-xs tabular-nums transition-colors disabled:cursor-default",
          r.own
            ? "border-primary bg-primary/25 font-semibold text-primary hover:bg-primary/35"
            : "border-border bg-muted/50 text-foreground/80 hover:border-foreground/30 hover:bg-muted",
        )}
      >
        <ReactionKey r={r} className="text-sm leading-none" />
        <span className="font-medium">{r.count}</span>
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 hidden w-max max-w-60 -translate-x-1/2 rounded-md bg-foreground px-2 py-1 text-center text-[11px] leading-snug text-background shadow-md group-hover/chip:block"
      >
        <span className="mb-0.5 block text-lg leading-none">
          <ReactionKey r={r} className="size-6" />
        </span>
        {label}
      </span>
    </span>
  );
}

/**
 * Under a message (as in Slack): its reactions as chips (emoji and count), then a round "add
 * reaction" button. A click on a chip adds or takes back the user's own.
 */
export function MessageReactions({
  m,
  features,
  align,
  onToggle,
}: {
  m: ChatMessage;
  features: RoomFeatures | null | undefined;
  align: "start" | "end";
  onToggle: (key: string) => void;
}) {
  const t = useTranslations("chat");
  const [picking, setPicking] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const reactions = m.reactions ?? [];
  if (reactions.length === 0) return null;
  const canAdd = reactionAllowed(features, "\u{1F44D}") || !!allowedReactions(features);
  return (
    <div className={cn("mt-1 flex flex-wrap items-center gap-1", align === "end" && "justify-end")} data-testid="chat-reactions">
      {reactions.map((r) => (
        <ReactionChip key={r.key} r={r} canToggle={r.own || reactionAllowed(features, r.key)} onToggle={() => onToggle(r.key)} />
      ))}
      {canAdd && (
        <button
          ref={anchor}
          type="button"
          onClick={() => setPicking((p) => !p)}
          aria-label={t("addReaction")}
          title={t("addReaction")}
          data-testid="chat-reaction-add"
          className="flex h-6 w-7 items-center justify-center rounded-full border border-border bg-muted/50 text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
        >
          <SmilePlus className="size-3.5" />
        </button>
      )}
      {picking && (
        <ReactionPicker
          features={features}
          anchor={anchor}
          onPick={(k) => {
            setPicking(false);
            onToggle(k);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}
