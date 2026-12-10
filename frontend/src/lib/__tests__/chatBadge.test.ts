import { describe, expect, it } from "vitest";
import { chatUnread } from "../chatBadge";
import shared from "./chatBadge.cases.json";

describe("chatUnread", () => {
  // The same cases test the server's count (backend/src/unread_badge.rs, push payloads).
  it.each(shared.cases)("agrees with the server: $why", ({ rooms, muted_networks, unread }) => {
    expect(chatUnread(rooms, muted_networks)).toBe(unread);
  });

  it("is 0 without rooms", () => {
    expect(chatUnread([], [])).toBe(0);
  });
});
