"use client";

import { useMemo } from "react";
import { Loader2, SearchX } from "lucide-react";
import { useChatSearch, useChatSearchStatus } from "@/hooks/useChatSearch";
import type { ChatSearchParams } from "@/lib/chatSearch";
import { formatNumber } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import { ChatSearchHitRow, openChatHit } from "./ChatSearchHit";

/** "Still indexing older messages… 40 %" under the search field, until the history is indexed. */
export function ChatSearchIndexing() {
  const t = useTranslations("chat");
  const { data } = useChatSearchStatus(true);
  if (!data || data.done) return null;
  return (
    <p className="text-xs text-muted-foreground" data-testid="chat-search-indexing">
      {t("searchIndexing", { percent: formatNumber(Math.max(0, Math.min(100, data.percent)) / 100, { style: "percent" }) })}
    </p>
  );
}

/**
 * The chat messages that match what is typed in the chat list's field, newest
 * first, with "Load more". A click opens the chat at the message.
 */
export function ChatSearchResults({ query, network, room }: { query: string; network?: string; room?: string }) {
  const t = useTranslations("chat");
  const params = useMemo<ChatSearchParams>(() => ({ q: query, network, room }), [query, network, room]);
  const { data, isLoading, isError, hasNextPage, fetchNextPage, isFetchingNextPage } = useChatSearch(params, true);
  const hits = useMemo(() => data?.pages.flatMap((p) => p.hits) ?? [], [data]);
  const first = data?.pages[0];

  return (
    <section aria-label={t("searchMessages")} data-testid="chat-search-results">
      <div className="flex items-center gap-2 px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <span>{t("searchMessages")}</span>
        {first && !first.mail_only && first.total > 0 && (
          <span className="ml-auto font-normal normal-case tracking-normal" data-testid="chat-search-total">
            {t("searchCount", { count: first.total })}
          </span>
        )}
      </div>
      {isLoading ? (
        <div className="flex justify-center p-6">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : isError ? (
        <p className="p-6 text-center text-sm text-destructive">{t("searchFailed")}</p>
      ) : first?.mail_only ? (
        <p className="p-6 text-center text-sm text-muted-foreground">{t("searchMailOnly")}</p>
      ) : hits.length === 0 ? (
        <div className="flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground" data-testid="chat-search-empty">
          <SearchX className="size-6" aria-hidden />
          {t("searchNoResults")}
        </div>
      ) : (
        <>
          <ul className="divide-y divide-border" data-testid="chat-search-hits">
            {hits.map((h) => (
              <ChatSearchHitRow key={`${h.account} ${h.room} ${h.event_id}`} hit={h} onOpen={openChatHit} />
            ))}
          </ul>
          {hasNextPage && (
            <div className="flex justify-center p-3">
              <button
                type="button"
                onClick={() => void fetchNextPage()}
                disabled={isFetchingNextPage}
                className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium text-primary hover:bg-accent disabled:opacity-60"
              >
                {isFetchingNextPage && <Loader2 className="size-4 animate-spin" />}
                {t("searchLoadMore")}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
