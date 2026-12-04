"use client";

import { useCallback } from "react";
import { useUiStore } from "@/stores/useUiStore";
import { useComposeStore } from "@/stores/useComposeStore";
import { useMessage } from "@/hooks/useMessages";
import { useIdentities } from "@/hooks/useIdentities";
import {
  buildReferences,
  buildReplyQuoteHtml,
  buildReplyQuoteText,
  buildReplySubject,
  extractHeader,
} from "@/lib/email-utils";

/**
 * Reply to the message open in the reading pane (phone header button and the
 * floating button while reading), from the identity the mail was sent to.
 * `reply` is null while no message is loaded.
 */
export function useReplyToOpenMessage(): (() => void) | null {
  const activeFolder = useUiStore((s) => s.activeFolder);
  const selectedMessageUid = useUiStore((s) => s.selectedMessageUid);
  const { data } = useMessage(activeFolder, selectedMessageUid ?? 0);
  const { data: identities } = useIdentities();

  const reply = useCallback(() => {
    if (!data) return;
    const messageId = extractHeader(data.raw_headers, "Message-ID");
    const refs = extractHeader(data.raw_headers, "References");
    const hasHtml = !!data.html?.trim();
    const recipients = [...data.to_addresses, ...data.cc_addresses].map((a) => a.address.toLowerCase());
    const identity = identities?.find((i) => recipients.includes(i.email.toLowerCase()))?.id ?? null;
    useComposeStore.getState().openReply({
      to: data.from_address,
      cc: "",
      subject: buildReplySubject(data.subject),
      body: hasHtml ? "<p></p>" : "",
      quotedHtml: hasHtml ? buildReplyQuoteHtml(data.html!, data.from_address, data.date) : null,
      quotedText: buildReplyQuoteText(data.text, data.from_address, data.date),
      inReplyTo: messageId,
      references: buildReferences(refs, messageId),
      fromIdentityId: identity,
      isHtml: hasHtml,
    });
  }, [data, identities]);

  return data ? reply : null;
}
