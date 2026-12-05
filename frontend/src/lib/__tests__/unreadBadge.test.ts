import { describe, expect, it } from "vitest";
import type { Folder } from "@/types/folder";
import { badgeText, totalUnread } from "../unreadBadge";
import shared from "./unreadBadge.cases.json";

const folder = (name: string, unread: number, extra: Partial<Folder> = {}): Folder =>
  ({
    id: name,
    name,
    delimiter: "/",
    attributes: [],
    is_subscribed: true,
    total_count: 100,
    unread_count: unread,
    recent_messages: [],
    ...extra,
  }) as unknown as Folder;

describe("totalUnread", () => {
  it("sums subscribed folders except spam and trash", () => {
    const folders = [
      folder("INBOX", 3),
      folder("Work", 2),
      folder("Work/Projects", 1),
      folder("Spam", 120),
      folder("Junk mail", 5, { attributes: ["\\Junk"] }),
      folder("Trash", 4),
      folder("Old/Trash", 7),
      folder("Unsubscribed", 9, { is_subscribed: false }),
    ];
    expect(totalUnread(folders)).toBe(6);
  });

  // The same cases test the server's count (backend/src/unread_badge.rs, GET /api/badge).
  it.each(shared.cases)("agrees with the server: $why", ({ folders, unread }) => {
    expect(totalUnread(folders.map((f) => folder(f.name, f.unread_count, f as Partial<Folder>)))).toBe(unread);
  });

  it("caps the badge text", () => {
    expect(badgeText(7)).toBe("7");
    expect(badgeText(99)).toBe("99");
    expect(badgeText(250)).toBe("99+");
  });
});
