"use client";

import { Bookmark, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { useChatSaved, useToggleSaved } from "@/hooks/useChatActions";
import { errorMessage } from "@/lib/apiErrors";
import { formatListDate } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import { useUiStore } from "@/stores/useUiStore";
import type { ChatSavedMessage } from "@/types/chat";
import { NetworkBadge } from "./RoomList";
import { useShownLabel } from "./useShownLabel";

function SavedRow({ s }: { s: ChatSavedMessage }) {
  const t = useTranslations("chat");
  const labelOf = useShownLabel();
  const unsave = useToggleSaved();
  const missing = s.kind === "missing";
  const label = missing ? t("savedMissing") : labelOf(s);
  const text = label === null ? (s.body ?? "") : s.kind === "media" && s.body ? t("withCaption", { label, text: s.body }) : label;
  const who = s.own ? t("you") : s.sender_name || s.sender || "";
  const open = () => {
    if (missing) return;
    const ui = useUiStore.getState();
    ui.setChatFocus(s.event_id);
    ui.setChatRoom(s.room);
  };
  return (
    <li className="group relative">
      <button
        type="button"
        onClick={open}
        disabled={missing}
        data-testid="chat-saved-row"
        className="flex w-full flex-col gap-0.5 px-3 py-2.5 pr-9 text-left transition-colors hover:bg-accent/60 disabled:opacity-60"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-sm font-medium">{s.room_name || s.room}</span>
          {s.network !== undefined && <NetworkBadge network={s.network ?? null} />}
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">{s.ts ? formatListDate(new Date(s.ts)) : ""}</span>
        </span>
        {!missing && who && <span className="truncate text-xs font-medium text-muted-foreground">{who}</span>}
        <span className="line-clamp-2 text-xs text-foreground/80">{text}</span>
      </button>
      <button
        type="button"
        aria-label={t("unsaveMessage")}
        title={t("unsaveMessage")}
        onClick={() => unsave.mutate({ room: s.room, eventId: s.event_id, saved: false }, { onError: (e) => toast.error(errorMessage(e)) })}
        className="absolute right-2 top-2 rounded p-1 text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground focus:opacity-100 group-hover:opacity-100"
      >
        <X className="size-3.5" />
      </button>
    </li>
  );
}

/** The saved messages (newest saved first); a click opens the chat at the message. */
export function SavedList() {
  const t = useTranslations("chat");
  const { data, isLoading, isError } = useChatSaved(true);
  if (isLoading)
    return (
      <div className="flex justify-center p-6">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  if (isError) return <p className="p-6 text-center text-sm text-destructive">{t("loadFailed")}</p>;
  if (!data?.length)
    return (
      <div className="flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground">
        <Bookmark className="size-6" aria-hidden />
        {t("savedEmpty")}
      </div>
    );
  return (
    <ul className="divide-y divide-border" data-testid="chat-saved-list">
      {data.map((s) => (
        <SavedRow key={`${s.room} ${s.event_id}`} s={s} />
      ))}
    </ul>
  );
}
