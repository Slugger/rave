import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";

// After a bulk action the search results reload, so hits that were moved or
// deleted leave them and the rest show their new flags, tags or snooze.

const { mockApiPatch, mockApiPost } = vi.hoisted(() => ({
  mockApiPatch: vi.fn(async () => ({ failed_uids: [] })),
  mockApiPost: vi.fn(async () => ({ failed_uids: [], tagged: 1, local_only: [] })),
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

import { useBulkDeleteMessages, useBulkMoveMessages, useBulkUpdateFlags } from "../useMessages";

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(["folders"], { folders: [{ name: "INBOX", id: "inbox-id" }, { name: "Trash", id: "trash-id" }] });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
  const searchReloaded = () => {
    const keys = invalidate.mock.calls.map(([f]) => JSON.stringify(f?.queryKey));
    return keys.includes('["search"]') && keys.includes('["search-server"]');
  };
  return { wrapper, searchReloaded };
}

describe("search results reload after bulk actions", () => {
  it("after a bulk move (delete to the trash, archive, move)", async () => {
    const { wrapper, searchReloaded } = setup();
    const { result } = renderHook(() => useBulkMoveMessages(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ fromFolder: "INBOX", toFolder: "Trash", uids: [1, 2] });
    });
    expect(searchReloaded()).toBe(true);
  });

  it("after a permanent bulk delete", async () => {
    const { wrapper, searchReloaded } = setup();
    const { result } = renderHook(() => useBulkDeleteMessages(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ folder: "Trash", uids: [3] });
    });
    expect(searchReloaded()).toBe(true);
  });

  it("after marking read or starring", async () => {
    const { wrapper, searchReloaded } = setup();
    const { result } = renderHook(() => useBulkUpdateFlags(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ folder: "INBOX", uids: [1], flags: ["\\Seen"], add: true });
    });
    expect(searchReloaded()).toBe(true);
  });
});
