"use client";

import { useMemo } from "react";
import { MessageCircle } from "lucide-react";
import { chatIsOn, useChatState } from "@/hooks/useChat";
import { useChatSearch } from "@/hooks/useChatSearch";
import { chatSearchReady, type ChatSearchParams } from "@/lib/chatSearch";
import { useTranslations } from "@/lib/i18n";
import { useUiStore } from "@/stores/useUiStore";
import { ChatSearchHitRow, openChatHit } from "./ChatSearchHit";

/** Chat hits shown above the mail results. */
export const CHAT_SECTION_HITS = 3;

/**
 * Mail search's "Chats" block: the newest chat messages that match the same
 * query, and "Show all in chat" (the chat view with the query in its field).
 * Only with chat on, hits, and a query that is not mail-only (in:, has:, ...).
 */
export function ChatSearchSection({ query }: { query: string }) {
  const t = useTranslations("chat");
  const { data: state } = useChatState();
  const q = query.trim();
  const enabled = chatIsOn(state) && chatSearchReady(q);
  const params = useMemo<ChatSearchParams>(() => ({ q }), [q]);
  const { data, isPlaceholderData } = useChatSearch(params, enabled, CHAT_SECTION_HITS);
  const first = data?.pages[0];
  if (!enabled || !first || isPlaceholderData || first.mail_only || first.hits.length === 0) return null;

  const showAll = () => {
    const ui = useUiStore.getState();
    ui.setChatSearchQuery(q);
    ui.setChatRoom(null);
    ui.setViewMode("chat");
  };

  return (
    <section aria-label={t("searchChats")} className="shrink-0 border-b border-border" data-testid="chat-search-section">
      <div className="flex items-center gap-1.5 px-3 pb-0.5 pt-2 text-xs font-semibold text-muted-foreground">
        <MessageCircle className="size-3.5" aria-hidden />
        <span>{t("searchChats")}</span>
        <button
          type="button"
          onClick={showAll}
          className="ml-auto rounded px-1.5 py-0.5 font-medium text-primary hover:bg-accent"
          data-testid="chat-search-show-all"
        >
          {t("searchShowAll", { count: first.total })}
        </button>
      </div>
      <ul className="divide-y divide-border/60">
        {first.hits.slice(0, CHAT_SECTION_HITS).map((h) => (
          <ChatSearchHitRow key={`${h.account} ${h.room} ${h.event_id}`} hit={h} compact onOpen={openChatHit} />
        ))}
      </ul>
    </section>
  );
}
