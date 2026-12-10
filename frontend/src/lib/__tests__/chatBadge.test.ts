import { describe, expect, it } from "vitest";
import { chatUnread } from "../chatBadge";
import shared from "./chatBadge.cases.json";

describe("chatUnread", () => {
  // The same cases test the server's count (backend/src/unread_badge.rs, push payloads).
  it.each(shared.cases)("agrees with the server: $why", (c) => {
    const { rooms, muted_networks, unread } = c;
    const muted_logins = "muted_logins" in c ? (c.muted_logins as string[]) : [];
    expect(chatUnread(rooms as Parameters<typeof chatUnread>[0], muted_networks, muted_logins)).toBe(unread);
  });

  it("is 0 without rooms", () => {
    expect(chatUnread([], [])).toBe(0);
  });
});
