"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import { toggledReactions } from "@/lib/chatActions";
import { CHAT_ROOMS_KEY, chatTimelineKey, type ChatSendText } from "@/hooks/useChat";
import type { ChatMessage, ChatRoomsResponse, ChatSavedMessage, ChatTimeline } from "@/types/chat";

export const CHAT_SAVED_KEY = ["chat", "saved"] as const;
export const CHAT_SAVED_IDS_KEY = ["chat", "saved", "ids"] as const;

const eventPath = (room: string, eventId: string) => `/chat/rooms/${encodeURIComponent(room)}/events/${encodeURIComponent(eventId)}`;

/** Change one message in every loaded page of the room's timeline. */
function patchMessage(qc: QueryClient, room: string, eventId: string, patch: (m: ChatMessage) => ChatMessage) {
  qc.setQueriesData<ChatTimeline>({ queryKey: chatTimelineKey(room) }, (old) =>
    old ? { ...old, messages: old.messages.map((m) => (m.event_id === eventId ? patch(m) : m)) } : old,
  );
}

/**
 * Toggle the user's reaction `key` on a message: shown at once (where the network allows fewer
 * per person, the oldest make way), sent, then the timeline loads again.
 */
export function useToggleReaction(room: string, limit: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ m, key }: { m: ChatMessage; key: string; me: { user_id: string; name: string } }) => {
      const own = (m.reactions ?? []).some((r) => r.key === key && r.own);
      return own
        ? apiDelete<unknown>(`${eventPath(room, m.event_id)}/reactions?key=${encodeURIComponent(key)}`)
        : apiPost<unknown>(`${eventPath(room, m.event_id)}/reactions`, { key });
    },
    onMutate: ({ m, key, me }) => {
      patchMessage(qc, room, m.event_id, (x) => ({ ...x, reactions: toggledReactions(x.reactions ?? [], key, me, limit) }));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: chatTimelineKey(room) }),
  });
}

/** Correct the user's own message (the inline editor's text, as the composer makes it). */
export function useEditChatMessage(room: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ eventId, text }: { eventId: string; text: ChatSendText }) =>
      apiPut<unknown>(eventPath(room, eventId), { body: text.body, formatted: text.formatted, plain: text.plain, mentions: text.mentions }),
    onMutate: ({ eventId, text }) => {
      patchMessage(qc, room, eventId, (x) => ({ ...x, body: text.body, formatted: text.formatted ?? null, edited: true }));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: chatTimelineKey(room) }),
  });
}

/** Delete the user's own message for everyone. */
export function useDeleteChatMessage(room: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (eventId: string) => apiDelete<unknown>(eventPath(room, eventId)),
    onMutate: (eventId) => {
      patchMessage(qc, room, eventId, (x) => ({ ...x, kind: "redacted", body: null, formatted: null, media: null, reactions: [], redactable: false, editable: false }));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: chatTimelineKey(room) }),
  });
}

/** Send a message (its latest text, or its file) to another chat. */
export function useForwardChatMessage(room: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ eventId, to }: { eventId: string; to: string }) => apiPost<unknown>(`${eventPath(room, eventId)}/forward`, { room: to }),
    onSuccess: (_, { to }) => qc.invalidateQueries({ queryKey: chatTimelineKey(to) }),
  });
}

/** Be notified about new answers in a thread. */
export function useFollowThread(room: string) {
  return useMutation({
    mutationFn: (root: string) => apiPost<unknown>(`${eventPath(room, root)}/follow`, {}),
  });
}

/** Mark a chat unread (or read again) in the list; reading it clears the mark. */
export function useMarkChatUnread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ room, unread }: { room: string; unread: boolean }) => apiPost<unknown>(`/chat/rooms/${encodeURIComponent(room)}/unread`, { unread }),
    onMutate: ({ room, unread }) => {
      qc.setQueryData<ChatRoomsResponse>(CHAT_ROOMS_KEY, (old) =>
        old ? { ...old, rooms: old.rooms.map((r) => (r.id === room ? { ...r, marked_unread: unread } : r)) } : old,
      );
    },
  });
}

/** Which messages are saved (IDs only: for the menus). */
export function useChatSavedIds(enabled = true) {
  return useQuery({
    queryKey: CHAT_SAVED_IDS_KEY,
    queryFn: () =>
      apiGet<{ saved: { room: string; event_id: string; saved_at: number }[] }>("/chat/saved?ids_only=true").then(
        (r) => new Set(r.saved.map((s) => `${s.room} ${s.event_id}`)),
      ),
    enabled,
    staleTime: 60_000,
  });
}

/** The saved messages as they show now (the "Saved" list). */
export function useChatSaved(enabled: boolean) {
  return useQuery({
    queryKey: CHAT_SAVED_KEY,
    queryFn: () => apiGet<{ saved: ChatSavedMessage[] }>("/chat/saved").then((r) => r.saved),
    enabled,
  });
}

/** Save or forget a message. */
export function useToggleSaved() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ room, eventId, saved }: { room: string; eventId: string; saved: boolean }) =>
      saved
        ? apiPut<unknown>("/chat/saved", { room, event_id: eventId })
        : apiDelete<unknown>(`/chat/saved?room=${encodeURIComponent(room)}&event_id=${encodeURIComponent(eventId)}`),
    onMutate: ({ room, eventId, saved }) => {
      qc.setQueryData<Set<string>>(CHAT_SAVED_IDS_KEY, (old) => {
        const next = new Set(old ?? []);
        if (saved) next.add(`${room} ${eventId}`);
        else next.delete(`${room} ${eventId}`);
        return next;
      });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["chat", "saved"] }),
  });
}
