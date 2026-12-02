"use client";

import { useEffect } from "react";
import { useFolders } from "@/hooks/useFolders";
import { setFaviconBadge, totalUnread } from "@/lib/unreadBadge";

/**
 * Shows the unread count of all subscribed folders (except spam and trash) in the
 * tab title and as a badge on the favicon.
 */
export function useDocumentTitle() {
  const { data } = useFolders();

  useEffect(() => {
    const unread = data ? totalUnread(data.folders) : 0;
    document.title = unread > 0 ? `(${unread}) Rav` : "Rav";
    setFaviconBadge(unread);
  }, [data]);
}
