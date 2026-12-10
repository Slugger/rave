import type { ChatRoom } from "@/types/chat";

/**
 * Unread chat messages on the Chat icon (and in the tab title and app badge):
 * the sum of what the rooms' rows show (the larger of unread and
 * notifications), leaving out rooms muted in Matrix, low-priority rooms and
 * rooms on a network whose notifications are off (Settings → Chat; `matrix`
 * is a room not bridged). The server counts the same for push payloads
 * (backend/src/unread_badge.rs; both tested against chatBadge.cases.json).
 */
export function chatUnread(rooms: Pick<ChatRoom, "network" | "unread" | "notifications" | "muted" | "low_priority">[], mutedNetworks: string[]): number {
  return rooms
    .filter((r) => !r.muted && !r.low_priority && !mutedNetworks.includes((r.network ?? "matrix").toLowerCase()))
    .reduce((sum, r) => sum + Math.max(0, r.unread, r.notifications), 0);
}
