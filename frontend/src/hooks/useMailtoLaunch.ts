"use client";

import { useEffect } from "react";
import { fetchAccounts } from "@/lib/api";
import { useComposeStore } from "@/stores/useComposeStore";
import { clearPendingMailto, parseMailto, pendingMailto, stashMailtoFromLocation, textToHtml } from "@/lib/mailto";

/**
 * Opened from a mailto: link (the installed app is the system's mail handler,
 * see protocol_handlers in the manifest): start a new message with its fields.
 * The link waits in session storage (stashed by the auth layout too) until the
 * session is confirmed, so signing in first does not lose it.
 */
export function useMailtoLaunch() {
  useEffect(() => {
    stashMailtoFromLocation();
    const href = pendingMailto();
    if (href === null) return;
    let cancelled = false;
    // The app may show a remembered account before its session is checked.
    fetchAccounts()
      .then((data) => {
        if (cancelled || data.accounts.length === 0) return;
        clearPendingMailto();
        const fields = parseMailto(href);
        if (!fields) return;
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
      })
      .catch(() => {
        // Not signed in: the layout goes to the login page; the link waits.
      });
    return () => {
      cancelled = true;
    };
  }, []);
}
