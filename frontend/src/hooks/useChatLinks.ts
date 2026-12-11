"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPut } from "@/lib/api";
import type { ChatLink } from "@/types/chat";

export const CHAT_LINKS_KEY = ["chat", "links"] as const;

/** The people in chats linked to the user's contacts (only while chat is on). */
export function useChatLinks(enabled = true) {
  return useQuery({
    queryKey: CHAT_LINKS_KEY,
    queryFn: async () => (await apiGet<{ links: ChatLink[] }>("/chat/links")).links,
    enabled,
    staleTime: 60_000,
  });
}

/**
 * Link a person (their Matrix ID) to a contact, or unlink them
 * (`contactId: null`). Chat lists, timelines and searches load again, with
 * the contact's name for them.
 */
export function useSetChatLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, contactId }: { userId: string; contactId: string | null }) =>
      apiPut<{ links: ChatLink[] }>("/chat/links", { user_id: userId, contact_id: contactId }),
    onSuccess: (r) => {
      qc.setQueryData(CHAT_LINKS_KEY, r.links);
      qc.invalidateQueries({ queryKey: ["chat", "rooms"] });
      qc.invalidateQueries({ queryKey: ["chat", "timeline"] });
      qc.invalidateQueries({ queryKey: ["chat", "search"] });
      qc.invalidateQueries({ queryKey: ["chat", "saved"] });
    },
  });
}

/** The link of `userId`, if any. */
export function linkOf(links: ChatLink[] | undefined, userId: string | null | undefined): ChatLink | undefined {
  if (!userId) return undefined;
  return links?.find((l) => l.user_id === userId);
}
