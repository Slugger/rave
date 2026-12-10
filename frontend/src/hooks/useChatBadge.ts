"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiPost } from "@/lib/api";
import { chatUnread } from "@/lib/chatBadge";
import { CHAT_ROOMS_KEY, useChatConnected, useChatRooms } from "@/hooks/useChat";
import { useNotificationPreferences } from "@/hooks/useNotificationPreferences";
import type { ChatRoomsResponse } from "@/types/chat";

/**
 * Unread chat messages on the Chat icon: the room list (kept live by the
 * WebSocket's chat events, no polling), without rooms that are off or snoozed,
 * low-priority rooms and networks or logins whose notifications are off; rooms
 * set to mentions count only mentions. 0 when chat is off.
 */
export function useChatUnread(): number {
  const on = useChatConnected();
  const { data } = useChatRooms(on);
  const { data: prefs } = useNotificationPreferences();
  if (!on || !data) return 0;
  return chatUnread(data.rooms, prefs?.chat_muted_networks ?? [], prefs?.chat_muted_logins ?? []);
}

/** What `POST /chat/read-all` answers. */
export interface MarkAllChatsReadResult {
  rooms: number;
  failed: number;
}

/**
 * Mark every chat with unread messages read (all accounts), up to its newest
 * message. The list shows them read at once; the next sync confirms it.
 */
export function useMarkAllChatsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<MarkAllChatsReadResult>("/chat/read-all", {}),
    onSuccess: () => {
      qc.setQueryData<ChatRoomsResponse>(CHAT_ROOMS_KEY, (old) =>
        old ? { ...old, rooms: old.rooms.map((r) => (r.unread || r.notifications ? { ...r, unread: 0, notifications: 0 } : r)) } : old,
      );
    },
  });
}
