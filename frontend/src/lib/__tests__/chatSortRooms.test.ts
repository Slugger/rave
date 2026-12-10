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
});
