"use client";

import { Paperclip } from "lucide-react";
import { Highlighted } from "@/components/mail/Highlighted";
import type { ChatSearchHit } from "@/lib/chatSearch";
import { formatListDate } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/useUiStore";
import { NetworkIcon } from "./NetworkIcon";

/** Open the chat at a hit (as a #/chat/<room>/<event> link does), in the chat view. */
export function openChatHit(hit: Pick<ChatSearchHit, "room" | "event_id">) {
  const ui = useUiStore.getState();
  ui.setChatFocus(hit.event_id);
  ui.setChatRoom(hit.room);
  if (ui.viewMode !== "chat") ui.setViewMode("chat");
}

/**
 * A chat message that matches a search: the room with its network, who wrote
 * it and when, the text around the match and, when the match is in a file,
 * the file's name and text. All plain text from the chat, the search terms marked.
 */
export function ChatSearchHitRow({
  hit,
  compact = false,
  onOpen,
}: {
  hit: ChatSearchHit;
  /** One line of text (mail search's chat block). */
  compact?: boolean;
  onOpen: (hit: ChatSearchHit) => void;
}) {
  const t = useTranslations("chat");
  const who = hit.own ? t("you") : hit.sender_name || hit.sender;
  const clamp = compact ? "line-clamp-1" : "line-clamp-2";
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(hit)}
        data-testid="chat-search-hit"
        data-room={hit.room}
        data-event={hit.event_id}
        className={cn(
          "flex w-full flex-col gap-0.5 px-3 text-left transition-colors hover:bg-accent/60",
          compact ? "py-1.5" : "py-2.5",
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <NetworkIcon network={hit.network} className="size-3.5" />
          <span className="min-w-0 truncate text-sm font-medium" data-testid="chat-search-hit-room">
            {hit.room_name || hit.room}
          </span>
          {hit.deleted && (
            <span className="shrink-0 text-[11px] italic text-muted-foreground" data-testid="chat-search-hit-deleted">
              {hit.deleted === "disappeared" ? t("keptDisappearedShort") : t("keptDeletedShort")}
            </span>
          )}
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">{hit.ts ? formatListDate(new Date(hit.ts)) : ""}</span>
        </span>
        <span className={cn("min-w-0 text-xs", clamp)} data-testid="chat-search-hit-text">
          <span className="font-medium text-muted-foreground">
            {hit.own ? who : <Highlighted text={who} ranges={hit.sender_highlights} />}
          </span>
          {hit.snippet && (
            <>
              <span className="text-muted-foreground">: </span>
              <span className="text-foreground/80">
                <Highlighted text={hit.snippet} ranges={hit.snippet_highlights} />
              </span>
            </>
          )}
        </span>
        {hit.filename && (
          <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground" data-testid="chat-search-hit-file">
            <Paperclip className="size-3 shrink-0" aria-hidden />
            <span className="min-w-0 truncate">
              <Highlighted text={hit.filename} ranges={hit.filename_highlights} />
            </span>
          </span>
        )}
        {hit.file_snippet && (!compact || !hit.snippet) && (
          <span className={cn("min-w-0 border-l-2 border-border pl-2 text-xs italic text-muted-foreground", clamp)} data-testid="chat-search-hit-file-text">
            <Highlighted text={hit.file_snippet} ranges={hit.file_highlights} />
          </span>
        )}
      </button>
    </li>
  );
}
