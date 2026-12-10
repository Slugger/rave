import type { ChatNotifyLevel, ChatRoom } from "@/types/chat";
import { roomNotify } from "./chatBadge";

/** The ways to mute a chat for a while (a room's menu). */
export type ChatSnoozePreset = "hour" | "eight" | "morning" | "week";

export const SNOOZE_PRESETS: ChatSnoozePreset[] = ["hour", "eight", "morning", "week"];

/** When a snooze started at `now` ends (ms): in 1 or 8 hours, at the next 08:00 (local time), or in a week. */
export function snoozeUntil(preset: ChatSnoozePreset, now: Date = new Date()): number {
  const t = now.getTime();
  switch (preset) {
    case "hour":
      return t + 3_600_000;
    case "eight":
      return t + 8 * 3_600_000;
    case "week":
      return t + 7 * 24 * 3_600_000;
    case "morning": {
      const d = new Date(now);
      d.setHours(8, 0, 0, 0);
      // Before 08:00 that is today's ("tomorrow" for someone up past midnight).
      if (d.getTime() <= t) d.setDate(d.getDate() + 1);
      return d.getTime();
    }
  }
}

/** The room is snoozed now (its end still ahead). */
export function isSnoozed(room: Pick<ChatRoom, "snoozed_until">, now: number = Date.now()): boolean {
  return typeof room.snoozed_until === "number" && room.snoozed_until > now;
}

/** What a room's row and header show about its notifications: nothing, "mentions" or "off" (also snoozed). */
export function notifyMark(room: Pick<ChatRoom, "notify" | "muted" | "snoozed_until">): Exclude<ChatNotifyLevel, "all"> | null {
  if (isSnoozed(room)) return "off";
  const level = roomNotify(room);
  return level === "all" ? null : level;
}

/**
 * The chats Settings → Chat lists as muted: snoozed, or set by the user to
 * mentions or off (not those that are so by the account's default), snoozed first.
 */
export function mutedRooms(rooms: ChatRoom[], now: number = Date.now()): ChatRoom[] {
  return rooms
    .filter((r) => isSnoozed(r, now) || (r.notify_custom && roomNotify(r) !== "all"))
    .sort((a, b) => (a.snoozed_until ?? Infinity) - (b.snoozed_until ?? Infinity));
}
