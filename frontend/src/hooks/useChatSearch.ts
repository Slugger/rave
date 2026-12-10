"use client";

import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  CHAT_SEARCH_PAGE,
  fetchChatSearch,
  fetchChatSearchStatus,
  type ChatSearchParams,
  type ChatSearchResponse,
} from "@/lib/chatSearch";

export const CHAT_SEARCH_STATUS_KEY = ["chat", "search-status"] as const;
export const chatSearchKey = (params: ChatSearchParams, limit: number) => ["chat", "search", params, limit] as const;

/** How often the index status is asked for while history is still being indexed. */
export const CHAT_SEARCH_STATUS_POLL = 5_000;

/**
 * Chat messages that match, a page at a time ("Load more" asks for the next
 * offset). Off while `enabled` is false (a query too short, chat not on).
 */
export function useChatSearch(params: ChatSearchParams, enabled: boolean, limit = CHAT_SEARCH_PAGE) {
  return useInfiniteQuery({
    queryKey: chatSearchKey(params, limit),
    queryFn: ({ pageParam, signal }) => fetchChatSearch(params, pageParam, limit, signal),
    initialPageParam: 0,
    getNextPageParam: (last: ChatSearchResponse) => {
      const next = last.offset + last.hits.length;
      return last.hits.length > 0 && next < last.total ? next : undefined;
    },
    enabled,
    retry: false,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

/**
 * How far the chats' history is indexed; asked for again every 5 s until it
 * is done while `enabled` (the field or the settings row is shown).
 */
export function useChatSearchStatus(enabled: boolean) {
  return useQuery({
    queryKey: CHAT_SEARCH_STATUS_KEY,
    queryFn: ({ signal }) => fetchChatSearchStatus(signal),
    enabled,
    retry: false,
    refetchInterval: (query) => (query.state.data && !query.state.data.done ? CHAT_SEARCH_STATUS_POLL : false),
  });
}
