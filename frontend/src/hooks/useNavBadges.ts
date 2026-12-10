"use client";

import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiPost } from "@/lib/api";
import { totalUnread } from "@/lib/unreadBadge";
import { useFolders } from "@/hooks/useFolders";
import { useUiStore } from "@/stores/useUiStore";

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

/** What `POST /folders/oldest-unread` answers: a message, or null. */
export type OldestUnread = { folder: string; uid: number } | null;

/**
 * Tapping the Mail icon with unread mail: open the oldest unread message the
 * icon counts, so repeated taps work through them oldest first. The message
 * open now is skipped (it may be unread only until the read delay runs out).
 * Resolves false when there is none (or the server could not say): the
 * caller then does what the icon always did.
 */
export function useOpenOldestUnread(): () => Promise<boolean> {
  return useCallback(async () => {
    const ui = useUiStore.getState();
    const skip =
      ui.viewMode === "mail" && ui.selectedMessageUid !== null
        ? { folder: ui.activeFolder, uid: ui.selectedMessageUid }
        : null;
    let next: OldestUnread;
    try {
      next = await apiPost<OldestUnread>("/folders/oldest-unread", skip ? { skip } : {});
    } catch {
      return false;
    }
    if (!next) return false;
    const now = useUiStore.getState();
    now.clearSearch();
    now.setViewMode("mail");
    if (next.folder !== now.activeFolder || now.activeTagId !== null || now.activeYear !== null || now.activeSource !== null || now.listFilters.length > 0) {
      now.setActiveFolder(next.folder);
    }
    useUiStore.getState().selectMessage(next.uid);
    return true;
  }, []);
}
