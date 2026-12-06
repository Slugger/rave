"use client";

import { useEffect } from "react";
import { fetchAccounts } from "@/lib/api";
import { useComposeStore } from "@/stores/useComposeStore";
import {
  clearPendingMailto,
  mailtoFromSearch,
  parseMailto,
  pendingMailto,
  savePendingMailto,
  stashMailtoFromLocation,
  textToHtml,
} from "@/lib/mailto";
import { SHARE_PENDING_EVENT, isFreshShare, savePendingShare, shareFromSearch } from "@/lib/shareTarget";
import { useSubscriptionDialog } from "@/hooks/useCalendarSubscriptions";
import { webcalFromSearch } from "@/lib/webcal";

/** The installed app's launch queue (Chrome): links the app is started with. */
type LaunchQueue = { setConsumer: (consumer: (params: { targetURL?: string }) => void) => void };

// The same link can come twice: as this page's address and from the launch
// queue (which also reports the launch that loaded the page).
let lastLink: { href: string; at: number } | null = null;

/**
 * A new message with the fields of a mailto: link (from a launch, or a link
 * clicked in a plain-text message). Returns false when it is not one.
 */
export function openComposeFromMailto(href: string): boolean {
  const fields = parseMailto(href);
  if (!fields) return false;
  useComposeStore.getState().openCompose();
  const { isHtml } = useComposeStore.getState();
  useComposeStore.setState({
    to: fields.to,
    cc: fields.cc,
    bcc: fields.bcc,
    showCc: fields.cc !== "",
    showBcc: fields.bcc !== "",
    subject: fields.subject,
    body: fields.body ? (isHtml ? textToHtml(fields.body) : fields.body) : "",
  });
  return true;
}

/**
 * Opened from a mailto: link (the installed app is the system's mail handler,
 * see protocol_handlers in the manifest): start a new message with its fields.
 * With launch_handler "focus-existing", a link clicked while the app is open
 * comes through the launch queue into the window already open, not a new one.
 * The link waits in session storage (stashed by the auth layout too) until the
 * session is confirmed, so signing in first does not lose it.
 */
export function useMailtoLaunch() {
  useEffect(() => {
    let cancelled = false;

    const openPending = () => {
      const href = pendingMailto();
      if (href === null) return;
      // The app may show a remembered account before its session is checked.
      fetchAccounts()
        .then((data) => {
          if (cancelled || data.accounts.length === 0) return;
          clearPendingMailto();
          openComposeFromMailto(href);
        })
        .catch(() => {
          // Not signed in: the layout goes to the login page; the link waits.
        });
    };

    const fresh = (href: string) => {
      const now = Date.now();
      if (lastLink && lastLink.href === href && now - lastLink.at < 5000) return false;
      lastLink = { href, at: now };
      return true;
    };

    const fromAddress = mailtoFromSearch(window.location.search);
    if (fromAddress !== null) fresh(fromAddress);
    stashMailtoFromLocation();
    openPending();

    const queue = (window as unknown as { launchQueue?: LaunchQueue }).launchQueue;
    queue?.setConsumer((params) => {
      if (!params.targetURL) return;
      // The queue has one consumer: a share (see useShareLaunch) comes here too.
      const share = shareFromSearch(new URL(params.targetURL).search);
      if (share !== null) {
        if (!isFreshShare(share)) return;
        savePendingShare(share);
        window.dispatchEvent(new Event(SHARE_PENDING_EVENT));
        return;
      }
      // A webcal: link (the app is the system's webcal: handler too).
      const webcal = webcalFromSearch(new URL(params.targetURL).search);
      if (webcal !== null) {
        useSubscriptionDialog.getState().openNew(webcal);
        return;
      }
      const href = mailtoFromSearch(new URL(params.targetURL).search);
      if (href === null || !fresh(href)) return;
      savePendingMailto(href);
      openPending();
    });

    return () => {
      cancelled = true;
    };
  }, []);
}
