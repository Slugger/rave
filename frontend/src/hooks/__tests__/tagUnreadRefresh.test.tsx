import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";

// The tags' badges count unread messages, so every read/unread change
// (single, bulk, swipe, mark all read) must reload the tag list.

const { mockApiPatch, mockApiPost } = vi.hoisted(() => ({
  mockApiPatch: vi.fn(),
  mockApiPost: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  apiGet: vi.fn(),
  apiPatch: mockApiPatch,
  apiPost: mockApiPost,
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
}));

vi.mock("@/lib/ws-context", () => ({
  useWsStatus: () => ({ status: "connected", failCount: 0 }),
}));

import { useBulkUpdateFlags, useUpdateFlags } from "../useMessages";
import { useMarkAllRead } from "../useFolders";

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(["folders"], { folders: [{ name: "INBOX", id: "inbox-id", unread_count: 3 }] });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
  const tagsReloaded = () => invalidate.mock.calls.some(([f]) => JSON.stringify(f?.queryKey) === '["tags"]');
  return { wrapper, tagsReloaded };
}

describe("tag unread counts refresh", () => {
  afterEach(() => {
    mockApiPatch.mockReset();
    mockApiPost.mockReset();
  });

  it("after marking one message read or unread", async () => {
    mockApiPatch.mockResolvedValue({});
    for (const add of [true, false]) {
      const { wrapper, tagsReloaded } = setup();
      const { result } = renderHook(() => useUpdateFlags(), { wrapper });
      result.current.mutate({ folder: "INBOX", uid: 1, flags: ["\\Seen"], add });
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(tagsReloaded()).toBe(true);
    }
  });

  it("not after a star", async () => {
    mockApiPatch.mockResolvedValue({});
    const { wrapper, tagsReloaded } = setup();
    const { result } = renderHook(() => useUpdateFlags(), { wrapper });
    result.current.mutate({ folder: "INBOX", uid: 1, flags: ["\\Flagged"], add: true });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(tagsReloaded()).toBe(false);
  });

  it("after a bulk read/unread change", async () => {
    mockApiPatch.mockResolvedValue({ status: "ok" });
    const { wrapper, tagsReloaded } = setup();
    const { result } = renderHook(() => useBulkUpdateFlags(), { wrapper });
    result.current.mutate({ folder: "INBOX", uids: [1, 2], flags: ["\\Seen"], add: false });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(tagsReloaded()).toBe(true);
  });

  it("after marking a folder read", async () => {
    mockApiPost.mockResolvedValue({});
    const { wrapper, tagsReloaded } = setup();
    const { result } = renderHook(() => useMarkAllRead(), { wrapper });
    result.current.mutate({ folder: "INBOX" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(tagsReloaded()).toBe(true);
  });
});
