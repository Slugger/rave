"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiPut } from "@/lib/api";
import { CHAT_ROOMS_KEY } from "@/hooks/useChat";
import { sortRooms } from "@/lib/chat";
import type { ChatNotifyLevel, ChatRoom, ChatRoomsResponse } from "@/types/chat";

/** A change to a chat's notifications (PUT /chat/rooms/{id}/notify). */
export type ChatNotifyChange = { level: ChatNotifyLevel } | { snooze_until: number } | { unsnooze: true };

/**
 * Set a chat's notification level (Matrix push rules, so other clients see it),
 * mute it for a while, or end that. The list takes the room as the server
 * answers it.
 */
export function useSetRoomNotify() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ room, change }: { room: string; change: ChatNotifyChange }) =>
      apiPut<{ room: ChatRoom }>(`/chat/rooms/${encodeURIComponent(room)}/notify`, change as Record<string, unknown>),
    onSuccess: ({ room }) => {
      qc.setQueryData<ChatRoomsResponse>(CHAT_ROOMS_KEY, (old) =>
        old ? { ...old, rooms: sortRooms(old.rooms.map((r) => (r.id === room.id ? room : r))) } : old,
      );
    },
  });
}
