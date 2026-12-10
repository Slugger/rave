"use client";

import { useEffect } from "react";
import { useFolders } from "@/hooks/useFolders";
import { useIdentities } from "@/hooks/useIdentities";
import { useListTitle } from "@/hooks/useFolderSources";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { setFaviconBadge, totalUnread } from "@/lib/unreadBadge";
import { useTranslations } from "@/lib/i18n";
import { reportUnreadToApp } from "@/lib/nativeBridge";
import { useChatUnread } from "@/hooks/useChatBadge";

/**
 * Window title: open folder and owner. Shows the unread count of all subscribed folders (except spam, trash, drafts and sent),
 * plus unread chat messages as the Chat icon counts them, as one number in the tab title, as a badge on the favicon and on
 * the installed app's icon (the server's push payloads count the same).
 */
export function useDocumentTitle() {
  const { data } = useFolders();
  const { data: identities } = useIdentities();
  const chatUnread = useChatUnread();
  const accountEmail = useAuthStore((s) => s.activeAccount()?.email);
  const viewMode = useUiStore((s) => s.viewMode);
  const listTitle = useListTitle();
  // Also re-renders on a change of language, so the title follows it.
  const tn = useTranslations("nav");

  // "(3) Inbox – Anna Berg": what is open, and whose mail (the default
  // identity's name, else the account), as the window title of the installed app.
  const owner =
    identities?.find((i) => i.is_default)?.display_name || identities?.[0]?.display_name || accountEmail || "Rave";
  const place = viewMode === "mail" ? listTitle : tn(viewMode);

  useEffect(() => {
    const unread = (data ? totalUnread(data.folders) : 0) + chatUnread;
    document.title = `${unread > 0 ? `(${unread}) ` : ""}${place} – ${owner}`;
    setFaviconBadge(unread);
    // Count on the installed app's icon, where the platform supports it
    // (Windows, macOS, ChromeOS; Android only shows a dot for notifications).
    const nav = navigator as Navigator & {
      setAppBadge?: (n?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (unread > 0) nav.setAppBadge?.(unread).catch(() => {});
    else nav.clearAppBadge?.().catch(() => {});
    // The Android app badges its icon from this (only once the folders are loaded).
    if (data) reportUnreadToApp(unread);
  }, [data, chatUnread, place, owner]);
}
