"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiPost } from "@/lib/api";
import { totalUnread } from "@/lib/unreadBadge";
import { useFolders } from "@/hooks/useFolders";

/**
 * Unread mail on the Mail icon: the folder list's counts (kept live by the
 * WebSocket), as the tab title counts them (`totalUnread`). 0 until loaded.
 */
export function useMailUnread(): number {
  const { data } = useFolders();
  return data ? totalUnread(data.folders) : 0;
}

/** What `POST /folders/mark-all-read` answers. */
export interface MarkAllFoldersReadResult {
  /** Folders marked read. */
  folders: number;
  /** Unread messages they had. */
  marked: number;
  /** Folders the mail server refused. */
  failed: number;
}

/**
 * Mark read every folder the Mail icon counts (not spam, trash, drafts or
 * sent), on the server, one folder after another.
 */
export function useMarkAllMailRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<MarkAllFoldersReadResult>("/folders/mark-all-read", {}),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["folders"] });
      queryClient.invalidateQueries({ queryKey: ["messages"] });
      // The tags' unread counts.
      queryClient.invalidateQueries({ queryKey: ["tags"] });
    },
  });
}
