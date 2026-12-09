"use client";

import { useMemo } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { apiGet } from "@/lib/api";
import { resolveFolderId } from "@/lib/folders";
import type { ThreadMessage } from "@/types/message";
import type { ThreadResponse } from "@/types/generated/ThreadResponse";
import { conversationRowKey } from "@/stores/useConversationRowsStore";

/** A conversation row to list the messages of. */
export interface ConversationRow {
  folder_name: string;
  uid: number;
  thread_count: number;
  unread_count: number;
}

const threadData = (results: { data?: ThreadMessage[] }[]) => results.map((r) => r.data);

/**
 * The messages of the expanded conversations in the message list (all
 * folders, oldest first), by `conversationRowKey`; missing while loading.
 *
 * From `GET /messages/{folder}/{uid}/thread`, which reads the cache only:
 * unlike the message itself it marks nothing read. The row's counts are part
 * of the key, so a new reply or a read change loads the list again.
 */
export function useConversationThreads(rows: ConversationRow[]): Map<string, ThreadMessage[]> {
  const queryClient = useQueryClient();
  // `combine` keeps the same array while no thread changes, so the map (and
  // the list's lines built from it) stays the same between renders.
  const threads = useQueries({
    queries: rows.map((r) => ({
      queryKey: ["conversation-thread", r.folder_name, r.uid, r.thread_count, r.unread_count],
      queryFn: () =>
        apiGet<ThreadResponse>(
          `/messages/${encodeURIComponent(resolveFolderId(queryClient, r.folder_name))}/${r.uid}/thread`,
        ).then((res) => res.thread),
      staleTime: 30_000,
    })),
    combine: threadData,
  });
  return useMemo(() => {
    const out = new Map<string, ThreadMessage[]>();
    rows.forEach((r, i) => {
      const data = threads[i];
      if (data) out.set(conversationRowKey(r.folder_name, r.uid), data);
    });
    return out;
  }, [rows, threads]);
}
