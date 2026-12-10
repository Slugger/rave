import { describe, expect, it } from "vitest";
import { isSnoozed, mutedRooms, notifyMark, snoozeUntil } from "../chatNotify";
import type { ChatRoom } from "@/types/chat";

const room = (over: Partial<ChatRoom>): ChatRoom => ({
  id: "!x:example.com",
  name: "X",
  network: null,
  is_group: true,
  direct: false,
  unread: 0,
  notifications: 0,
  ts: null,
  last: null,
  avatar: null,
  ...over,
});

describe("snoozeUntil", () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 10, h, m);

  it("an hour, eight hours and a week from now", () => {
    const now = at(14, 30);
    expect(snoozeUntil("hour", now)).toBe(now.getTime() + 3_600_000);
    expect(snoozeUntil("eight", now)).toBe(now.getTime() + 8 * 3_600_000);
    expect(snoozeUntil("week", now)).toBe(now.getTime() + 7 * 24 * 3_600_000);
  });

  it("until the next 08:00: tomorrow in the day, still today after midnight", () => {
    expect(snoozeUntil("morning", at(14, 30))).toBe(new Date(2026, 11, 11, 8).getTime());
    expect(snoozeUntil("morning", at(8))).toBe(new Date(2026, 11, 11, 8).getTime());
    expect(snoozeUntil("morning", at(1, 15))).toBe(new Date(2026, 11, 10, 8).getTime());
  });
});

describe("notification marks", () => {
  const now = Date.now();
  it("off (also snoozed), mentions, nothing for every message; older servers' muted is off", () => {
    expect(notifyMark(room({ notify: "all" }))).toBeNull();
    expect(notifyMark(room({}))).toBeNull();
    expect(notifyMark(room({ notify: "mentions" }))).toBe("mentions");
    expect(notifyMark(room({ notify: "off" }))).toBe("off");
    expect(notifyMark(room({ muted: true }))).toBe("off");
    expect(notifyMark(room({ notify: "all", snoozed_until: now + 60_000 }))).toBe("off");
    expect(isSnoozed(room({ snoozed_until: now - 1 }), now)).toBe(false);
  });

  it("lists the chats the user muted, snoozed first", () => {
    const rooms = [
      room({ id: "a", notify: "off", notify_custom: true }),
      room({ id: "b", notify: "mentions", notify_custom: false }),
      room({ id: "c", notify: "off", notify_custom: true, snoozed_until: now + 120_000 }),
      room({ id: "d", notify: "all", notify_custom: true }),
      room({ id: "e", notify: "off", notify_custom: true, snoozed_until: now + 60_000 }),
    ];
    expect(mutedRooms(rooms, now).map((r) => r.id)).toEqual(["e", "c", "a"]);
  });
});
