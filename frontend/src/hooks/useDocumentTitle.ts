"use client";

import { useEffect } from "react";
import { useFolders } from "@/hooks/useFolders";
import { setFaviconBadge, totalUnread } from "@/lib/unreadBadge";

/**
 * Shows the unread count of all subscribed folders (except spam and trash) in the
 * tab title, as a badge on the favicon and on the installed app's icon.
 */
export function useDocumentTitle() {
  const { data } = useFolders();

  useEffect(() => {
    const unread = data ? totalUnread(data.folders) : 0;
    document.title = unread > 0 ? `(${unread}) Rav` : "Rav";
    setFaviconBadge(unread);
    // Count on the installed app's icon, where the platform supports it
    // (Windows, macOS, ChromeOS; Android only shows a dot for notifications).
    const nav = navigator as Navigator & {
      setAppBadge?: (n?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (unread > 0) nav.setAppBadge?.(unread).catch(() => {});
    else nav.clearAppBadge?.().catch(() => {});
  }, [data]);
}
