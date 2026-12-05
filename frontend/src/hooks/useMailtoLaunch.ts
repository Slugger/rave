"use client";

import { useEffect } from "react";
import { useComposeStore } from "@/stores/useComposeStore";
import { mailtoFromSearch, parseMailto, textToHtml } from "@/lib/mailto";

/**
 * Opened from a mailto: link (the installed app is the system's mail handler,
 * see protocol_handlers in the manifest): start a new message with its fields,
 * and take the link out of the address so a reload does not open it again.
 */
export function useMailtoLaunch() {
  useEffect(() => {
    const href = mailtoFromSearch(window.location.search);
    if (href === null) return;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.hash);
    const fields = parseMailto(href);
    if (!fields) return;
    const compose = useComposeStore.getState();
    compose.openCompose();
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
  }, []);
}
