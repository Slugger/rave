"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { formatFolderName } from "@/components/mail/FolderTree";
import { DEFAULT_VIEW, viewToHash } from "@/lib/urlState";
import { subscribeToPush, usePushThisDevice } from "@/lib/pushThisDevice";
import { isNativeApp } from "@/lib/nativeBridge";
import { translate } from "@/lib/i18n";
import { useNotificationPreferences } from "./useNotificationPreferences";
import { useQuietHours, isQuietTime } from "./useQuietHours";
import type { MailEvent } from "./useWebSocket";

export function useNotifications() {
  const [permission, setPermission] = useState<NotificationPermission>(() => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      return "denied";
    }
    return Notification.permission;
  });
  const [bannerDismissed, setBannerDismissed] = useState(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("rav-notif-banner-dismissed") === "true";
  });

  const { data: prefs } = useNotificationPreferences();
  const { prefs: quietHours } = useQuietHours();
  // Turned off for this device only (Settings → Notifications → On this device).
  const thisDevice = usePushThisDevice();

  // In the Android app, the app shows notifications (Settings → Notifications).
  const showBanner = permission === "default" && !bannerDismissed && !isNativeApp();

  // With permission, subscribe this browser to Web Push so new mail is announced
  // while Rav is closed. The server then sends the OS notifications.
  const [pushActive, setPushActive] = useState(false);
  useEffect(() => {
    if (permission !== "granted" || !prefs?.enabled || !thisDevice || isNativeApp()) return;
    let cancelled = false;
    subscribeToPush()
      .then((ok) => { if (!cancelled) setPushActive(ok); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [permission, prefs?.enabled, thisDevice]);

  const requestPermission = useCallback(async () => {
    if (!("Notification" in window)) return;
    const result = await Notification.requestPermission();
    setPermission(result);
  }, []);

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
    localStorage.setItem("rav-notif-banner-dismissed", "true");
  }, []);

  // Re-check permission on visibility change
  useEffect(() => {
    if (!("Notification" in window)) return;
    const check = () => setPermission(Notification.permission);
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, []);

  const handleEvent = useCallback(
    (event: MailEvent) => {
      // INBOX after filtering (NewMail), other folders when new mail lands there.
      const folder = event.data?.folder;
      if (!folder) return;
      const isNew =
        event.type === "NewMail" || (event.type === "FolderStateChanged" && folder !== "INBOX");
      if (!isNew || !prefs?.enabled) return;
      // Spam and trash never notify, even when picked under Notifications.
      if (/(^|[/.])(spam|junk|trash|bin)$/i.test(folder)) return;
      // A folder change with nothing new (a delete, a move, imported mail) is not new mail.
      if ((event.data?.count ?? 0) < 1) return;
      if ((event.data?.count ?? 0) > 20) return;
      if (!prefs.folders.includes(folder)) return;

      const count = event.data?.count ?? 0;
      const address = event.data?.latest_sender;
      const sender = event.data?.latest_from_name || address;
      const t = translate("notifications");
      const subject = event.data?.latest_subject || t("noSubject");
      const uid = event.data?.latest_uid ?? null;
      const folderLabel = formatFolderName(folder);

      // What matters first: who wrote and what about. Several at once: how many, where.
      // Sender and subject in the title: on Linux, Chrome puts the site's address
      // in front of the body text, which leaves little room there.
      const latest = sender ? `${sender} – ${subject}` : subject;
      const title = count > 1 ? t("newMessages", { count, folder: folderLabel }) : latest;
      const body = count > 1 ? latest : folderLabel;

      const open = () => {
        window.focus();
        window.location.hash = viewToHash({ ...DEFAULT_VIEW, folder, uid: count > 1 ? null : uid });
      };

      if (document.hidden || !document.hasFocus()) {
        // Tab is hidden or window is unfocused — show OS notification unless in quiet hours.
        // With Web Push the service worker shows it (also when the app is closed).
        if (permission === "granted" && thisDevice && !pushActive && !isQuietTime(quietHours)) {
          void showSystemNotification(title, {
            body,
            tag: `rav-${folder}`,
            icon: "/icon-192.png",
            badge: "/icon-192.png",
            // Settings → Notifications → Notification sound.
            silent: !prefs.sound,
            data: { hash: viewToHash({ ...DEFAULT_VIEW, folder, uid: count > 1 ? null : uid }) },
          }, open);
        }
      } else {
        // Tab is visible and focused — show in-app toast.
        toast(title, {
          description: body,
          action: { label: t("view"), onClick: open },
        });
      }
    },
    [permission, prefs, quietHours, pushActive, thisDevice],
  );

  return {
    permission,
    showBanner,
    requestPermission,
    dismissBanner,
    handleEvent,
  };
}

/**
 * Show an OS notification. Through the service worker when there is one: that is the
 * only way on Android (and in the installed app), and a click there is handled by
 * sw.js. Otherwise with the page-level Notification API.
 */
async function showSystemNotification(
  title: string,
  options: NotificationOptions & { badge?: string },
  onClick: () => void,
): Promise<void> {
  const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  if (reg) {
    await reg.showNotification(title, options);
    return;
  }
  const notification = new Notification(title, options);
  notification.onclick = () => {
    onClick();
    notification.close();
  };
}
