import type { ChatRoom } from "@/types/chat";

/** A room's notification level: its `notify`, or for older servers `off` when muted. */
export function roomNotify(r: Pick<ChatRoom, "notify" | "muted">): "all" | "mentions" | "off" {
  return r.notify ?? (r.muted ? "off" : "all");
}

/**
 * Whether a room's network or network logins have their notifications off
 * (Settings → Chat): its network is muted (`matrix` is a room not bridged), or
 * it is in at least one of the user's logins and all of them are muted (a group
 * both WhatsApp numbers are in still notifies when one is on).
 */
export function chatSourceMuted(network: string | null, logins: string[] | undefined, mutedNetworks: string[], mutedLogins: string[] = []): boolean {
  if (mutedNetworks.includes((network ?? "matrix").toLowerCase())) return true;
  return !!logins && logins.length > 0 && logins.every((l) => mutedLogins.includes(l.toLowerCase()));
}

/**
 * Unread chat messages on the Chat icon (and in the tab title and app badge):
 * per room what its row shows (the larger of unread and notifications); for a
 * room set to "mentions and replies" only what notifies (`notifications`);
 * nothing for rooms that are off or snoozed, low-priority rooms and rooms on a
 * network or login whose notifications are off (Settings → Chat). The server
 * counts the same for push payloads (backend/src/unread_badge.rs; both tested
 * against chatBadge.cases.json).
 */
export function chatUnread(
  rooms: Pick<ChatRoom, "network" | "unread" | "notifications" | "muted" | "notify" | "low_priority" | "logins">[],
  mutedNetworks: string[],
  mutedLogins: string[] = [],
): number {
  return rooms.reduce((sum, r) => {
    if (r.low_priority || chatSourceMuted(r.network, r.logins, mutedNetworks, mutedLogins)) return sum;
    const level = roomNotify(r);
    if (level === "off") return sum;
    if (level === "mentions") return sum + Math.max(0, r.notifications);
    return sum + Math.max(0, r.unread, r.notifications);
  }, 0);
}

/**
 * The next unread chat for the Chat icon (as Mail's icon opens the oldest
 * unread mail): of the rooms the badge counts, the one whose newest message is
 * the oldest (the chat waiting longest), past the rooms in `skip` (the open
 * one, whose read receipt may not have come back yet, and those the taps
 * before opened), so repeated taps work through them.
 */
export function nextUnreadChat<R extends Pick<ChatRoom, "id" | "ts" | "network" | "unread" | "notifications" | "muted" | "notify" | "low_priority" | "logins">>(
  rooms: R[],
  mutedNetworks: string[],
  mutedLogins: string[] = [],
  skip: string | string[] | null = null,
): R | null {
  const skipped = new Set(skip === null ? [] : Array.isArray(skip) ? skip : [skip]);
  const waiting = rooms.filter((r) => !skipped.has(r.id) && chatUnread([r], mutedNetworks, mutedLogins) > 0);
  waiting.sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
  return waiting[0] ?? null;
}
