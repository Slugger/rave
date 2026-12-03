"use client";

import { useEffect } from "react";
import { useFolders } from "@/hooks/useFolders";
import { useIdentities } from "@/hooks/useIdentities";
import { formatFolderName } from "@/components/mail/FolderTree";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { setFaviconBadge, totalUnread } from "@/lib/unreadBadge";

/**
 * Window title: open folder and owner. Shows the unread count of all subscribed folders (except spam and trash) in the
 * tab title, as a badge on the favicon and on the installed app's icon.
 */
export function useDocumentTitle() {
  const { data } = useFolders();
  const { data: identities } = useIdentities();
  const accountEmail = useAuthStore((s) => s.activeAccount()?.email);
  const viewMode = useUiStore((s) => s.viewMode);
  const activeFolder = useUiStore((s) => s.activeFolder);

  // "(3) Inbox – Henrik Ekblad": what is open, and whose mail (the default
  // identity's name, else the account), as the window title of the installed app.
  const owner =
    identities?.find((i) => i.is_default)?.display_name || identities?.[0]?.display_name || accountEmail || "Rave";
  const place =
    viewMode === "mail" ? formatFolderName(activeFolder) : viewMode.charAt(0).toUpperCase() + viewMode.slice(1);

  useEffect(() => {
    const unread = data ? totalUnread(data.folders) : 0;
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
  }, [data, place, owner]);
}
