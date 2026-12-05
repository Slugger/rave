import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, type InfiniteData } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";

const { mockApiGet, mockApiPost } = vi.hoisted(() => ({ mockApiGet: vi.fn(), mockApiPost: vi.fn() }));

vi.mock("@/lib/api", () => ({ apiGet: mockApiGet, apiPost: mockApiPost, apiPatch: vi.fn(), apiDelete: vi.fn() }));
vi.mock("@/lib/ws-context", () => ({
  useWsStatus: () => ({ status: "connected", failCount: 0 }),
}));

import { useMessages, useMoveMessage } from "../useMessages";
import { useFolderYears } from "../useFolderYears";
import { folderYearsKey, messageListKey, newYearTzOffset } from "@/lib/messageLists";
import { useUiStore } from "@/stores/useUiStore";
import type { MessagesResponse } from "@/types/message";

const folder = (name: string) => ({
  id: `id-${name}`,
  name,
  delimiter: "/",
  attributes: [],
  is_subscribed: true,
  total_count: 0,
  unread_count: 0,
  recent_messages: [],
});
const FOLDERS = { folders: [folder("INBOX"), folder("Archive")] };

const page = (uids: number[], total = uids.length, n = 0) => ({
  messages: uids.map((uid) => ({ uid, thread_count: 1, unread_count: 0, flags: "\\Seen", folder_name: "Archive" })),
  total_count: total,
  page: n,
  per_page: 50,
  syncing: false,
});

/** apiGet answering the folder list itself and `other` for the rest. */
function answer(other: (path: string) => unknown) {
  mockApiGet.mockImplementation((path: string) =>
    Promise.resolve(path === "/folders" || path.startsWith("/folders?") ? FOLDERS : other(path)),
  );
}

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(["folders"], FOLDERS);
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  return { queryClient, wrapper };
}

describe("archive by year: lists and counts", () => {
  beforeEach(() => {
    useUiStore.setState({ activeFolder: "Archive", activeYear: 2025, conversationView: true, selectedMessageUid: null });
  });
  afterEach(() => {
    mockApiGet.mockReset();
    mockApiPost.mockReset();
    useUiStore.setState({ activeFolder: "INBOX", activeYear: null });
  });

  it("asks for the year's list, in the browser's time zone, and pages through it", async () => {
    const { wrapper } = setup();
    answer((path) => (path.includes("page=0") ? page([9, 8], 120) : page([7], 120, 1)));
    const { result } = renderHook(() => useMessages("Archive", 2025), { wrapper });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    expect(mockApiGet).toHaveBeenCalledWith(
      `/folders/id-Archive/messages?page=0&per_page=50&year=2025&tz_offset=${newYearTzOffset()}`,
    );
    expect(result.current.hasNextPage).toBe(true);
    await act(() => result.current.fetchNextPage());
    expect(mockApiGet).toHaveBeenLastCalledWith(expect.stringContaining("page=1&per_page=50&year=2025"));
  });

  it("the whole folder's list stays as it was", async () => {
    const { wrapper } = setup();
    answer(() => page([1]));
    renderHook(() => useMessages("Archive"), { wrapper });
    await waitFor(() => expect(mockApiGet).toHaveBeenCalledWith("/folders/id-Archive/messages?page=0&per_page=50"));
  });

  it("a move out of the archive leaves the year's list at once and refreshes the year counts", async () => {
    const { queryClient, wrapper } = setup();
    queryClient.setQueryData(messageListKey("Archive", 2025), { pages: [page([9, 8, 7])], pageParams: [0] });
    queryClient.setQueryData(messageListKey("Archive"), { pages: [page([10, 9, 8, 7])], pageParams: [0] });
    useUiStore.setState({ selectedMessageUid: 8 });

    let years = { years: [{ year: 2025, count: 3, unread: 0 }], cached_count: 3, total_count: 3, complete: true };
    answer((path) => (path.includes("/years") ? years : page([])));
    const counts = renderHook(() => useFolderYears("Archive", true), { wrapper });
    await waitFor(() => expect(counts.result.current.data?.years[0].count).toBe(3));

    let settle: (v: unknown) => void = () => {};
    mockApiPost.mockReturnValue(new Promise((r) => (settle = r)));
    const move = renderHook(() => useMoveMessage(), { wrapper });
    act(() => move.result.current.mutate({ fromFolder: "Archive", toFolder: "INBOX", uid: 8 }));

    // Optimistic: gone from both lists of the archive; the next row of the year opens.
    await waitFor(() => {
      const year = queryClient.getQueryData<InfiniteData<MessagesResponse>>(messageListKey("Archive", 2025));
      expect(year?.pages[0].messages.map((m) => m.uid)).toEqual([9, 7]);
      expect(year?.pages[0].total_count).toBe(2);
    });
    const all = queryClient.getQueryData<InfiniteData<MessagesResponse>>(messageListKey("Archive"));
    expect(all?.pages[0].messages.map((m) => m.uid)).toEqual([10, 9, 7]);
    expect(useUiStore.getState().selectedMessageUid).toBe(7);

    years = { years: [{ year: 2025, count: 2, unread: 0 }], cached_count: 2, total_count: 2, complete: true };
    await act(async () => settle({ status: "ok", new_uid: 99 }));
    await waitFor(() => expect(counts.result.current.data?.years[0].count).toBe(2));
    expect(queryClient.getQueryState(folderYearsKey("Archive"))?.dataUpdateCount).toBeGreaterThan(1);
  });

  it("puts the year's list back when the move fails", async () => {
    const { queryClient, wrapper } = setup();
    queryClient.setQueryData(messageListKey("Archive", 2025), { pages: [page([9, 8])], pageParams: [0] });
    answer(() => page([9, 8]));
    mockApiPost.mockRejectedValue(new Error("no"));
    const move = renderHook(() => useMoveMessage(), { wrapper });
    await act(async () => {
      await move.result.current.mutateAsync({ fromFolder: "Archive", toFolder: "INBOX", uid: 8 }).catch(() => {});
    });
    const year = queryClient.getQueryData<InfiniteData<MessagesResponse>>(messageListKey("Archive", 2025));
    expect(year?.pages[0].messages.map((m) => m.uid)).toEqual([9, 8]);
  });

  it("counts are asked for again while the folder is still syncing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { wrapper } = setup();
      answer(() => ({ years: [], cached_count: 10, total_count: 20, complete: false }));
      const yearCalls = () => mockApiGet.mock.calls.filter(([path]) => String(path).includes("/years")).length;
      renderHook(() => useFolderYears("Archive", true), { wrapper });
      await waitFor(() => expect(yearCalls()).toBe(1));
      await act(() => vi.advanceTimersByTimeAsync(15_000));
      await waitFor(() => expect(yearCalls()).toBe(2));
    } finally {
      vi.useRealTimers();
    }
  });
});
