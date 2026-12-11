import { describe, expect, it } from "vitest";
import { sortRooms } from "../chat";
import type { ChatRoom } from "@/types/chat";

const room = (id: string, ts: number | null): ChatRoom => ({
  id,
  name: id,
  network: "whatsapp",
  is_group: false,
  direct: true,
  unread: 0,
  notifications: 0,
  ts,
  last: null,
  avatar: null,
});

describe("sortRooms", () => {
  it("puts the newest last message first and rooms without one at the end", () => {
    const sorted = sortRooms([room("empty", null), room("old", 1_600_000_000_000), room("new", 1_700_000_000_000)]);
    expect(sorted.map((r) => r.id)).toEqual(["new", "old", "empty"]);
  });

  it("keeps a muted room where it was when muted, and moves it again once unmuted", () => {
    const muted = { ...room("muted", 3_000), notify: "off" as const, muted_since: 1_500 };
    const rooms = [muted, room("a", 2_000), room("b", 1_000)];
    expect(sortRooms(rooms).map((r) => r.id)).toEqual(["a", "muted", "b"]);
    // Muted elsewhere (no time known): sorted by its last message as before.
    expect(sortRooms([{ ...muted, muted_since: null }, room("a", 2_000)]).map((r) => r.id)).toEqual(["muted", "a"]);
    // Back on: the stored time no longer counts.
    expect(sortRooms([{ ...muted, notify: "all" as const }, room("a", 2_000)]).map((r) => r.id)).toEqual(["muted", "a"]);
  });
});
