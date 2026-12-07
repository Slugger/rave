import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";

import { applyFolderUnread } from "@/lib/folders";
import type { FoldersResponse } from "@/types/folder";

function client(inbox: number): QueryClient {
  const qc = new QueryClient();
  const folder = (name: string, unread_count: number) => ({
    id: `id-${name}`,
    name,
    delimiter: "/",
    attributes: [],
    is_subscribed: true,
    total_count: 10,
    unread_count,
    recent_messages: [],
  });
  qc.setQueryData<FoldersResponse>(["folders"], { folders: [folder("INBOX", inbox), folder("Work", 2)] } as unknown as FoldersResponse);
  return qc;
}

const unread = (qc: QueryClient, name: string) =>
  qc.getQueryData<FoldersResponse>(["folders"])?.folders.find((f) => f.name === name)?.unread_count;

describe("applyFolderUnread", () => {
  it("gives the folder list the count read with the message list", () => {
    // Mail synced while the inbox was opened: unread rows, the folder list still at 0.
    const qc = client(0);
    applyFolderUnread(qc, "INBOX", 7);
    expect(unread(qc, "INBOX")).toBe(7);
    expect(unread(qc, "Work")).toBe(2);
  });

  it("leaves the cache alone when the count agrees or is not given", () => {
    const qc = client(3);
    const before = qc.getQueryData(["folders"]);
    applyFolderUnread(qc, "INBOX", 3);
    applyFolderUnread(qc, "INBOX", undefined);
    applyFolderUnread(qc, "Unknown", 9);
    expect(qc.getQueryData(["folders"])).toBe(before);
  });

  it("does not overwrite an optimistic count while a mutation runs", async () => {
    const qc = client(3);
    let finish: () => void = () => {};
    const gate = new Promise<void>((resolve) => (finish = resolve));
    const running = qc.getMutationCache().build(qc, { mutationFn: () => gate }).execute(undefined);
    applyFolderUnread(qc, "INBOX", 9);
    expect(unread(qc, "INBOX")).toBe(3);
    finish();
    await running;
    applyFolderUnread(qc, "INBOX", 9);
    expect(unread(qc, "INBOX")).toBe(9);
  });
});
