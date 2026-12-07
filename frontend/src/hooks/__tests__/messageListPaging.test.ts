import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";

const { mockApiGet } = vi.hoisted(() => ({ mockApiGet: vi.fn() }));

vi.mock("@/lib/api", () => ({ apiGet: mockApiGet }));
vi.mock("@/lib/ws-context", () => ({
  useWsStatus: () => ({ status: "connected", failCount: 0 }),
}));

import { useMessages } from "../useMessages";
import { useFolders } from "../useFolders";
import { useUiStore } from "@/stores/useUiStore";

// A folder of 130 conversations, newest first: row i has uid 1000 - i.
const TOTAL = 130;
const uidAt = (i: number) => 1000 - i;
const row = (i: number) => ({ uid: uidAt(i), thread_count: 1, unread_count: 0, flags: "" });

/** The server's answer: rows page * per_page .. (page + 1) * per_page. */
function serverPage(url: string) {
  const q = new URL(url, "http://x").searchParams;
  const page = Number(q.get("page"));
  const perPage = Number(q.get("per_page"));
  const from = page * perPage;
  const rows = Array.from({ length: Math.max(0, Math.min(perPage, TOTAL - from)) }, (_, k) => row(from + k));
  return { messages: rows, total_count: TOTAL, page, per_page: perPage, syncing: false, folder_unread: 0 };
}

const FOLDERS = {
  folders: [
    {
      id: "inbox-id",
      name: "INBOX",
      delimiter: "/",
      attributes: [],
      is_subscribed: true,
      total_count: TOTAL,
      unread_count: 0,
      // The folder list's preview: the newest 20 conversations.
      recent_messages: Array.from({ length: 20 }, (_, i) => row(i)),
    },
  ],
};

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  return { queryClient, wrapper };
}

describe("message list paging", () => {
  beforeEach(() => {
    useUiStore.setState({ conversationView: true });
    mockApiGet.mockImplementation(async (url: string) => (url.startsWith("/folders?") || url === "/folders" ? FOLDERS : serverPage(url)));
  });
  afterEach(() => {
    mockApiGet.mockReset();
  });

  it("scrolling past a list seeded by the folder preview skips no rows", async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => ({ folders: useFolders(), list: useMessages("INBOX") }), { wrapper });
    await waitFor(() => expect(result.current.list.data?.pages[0].messages).toHaveLength(20));

    // Load to the end, as scrolling does.
    for (let pages = 1; pages < 4; pages++) {
      await act(() => result.current.list.fetchNextPage());
      await waitFor(() => expect(result.current.list.data?.pages).toHaveLength(pages + 1));
    }
    expect(result.current.list.hasNextPage).toBe(false);

    const uids = result.current.list.data!.pages.flatMap((p) => p.messages.map((m) => m.uid));
    expect(uids).toEqual(Array.from({ length: TOTAL }, (_, i) => uidAt(i)));
    // Rows 20-49 come from page 0, without the 20 already shown.
    const listUrls = mockApiGet.mock.calls.map((c) => c[0] as string).filter((u) => u.includes("/messages?"));
    expect(listUrls.map((u) => u.match(/page=\d+&per_page=\d+/)![0])).toEqual([
      "page=0&per_page=50",
      "page=1&per_page=50",
      "page=2&per_page=50",
    ]);
  });

  it("pages through a list it loaded itself in pages of 50", async () => {
    const { queryClient, wrapper } = setup();
    queryClient.setQueryData(["folders"], FOLDERS);
    const { result } = renderHook(() => useMessages("INBOX"), { wrapper });
    await waitFor(() => expect(result.current.data?.pages[0].messages).toHaveLength(50));
    await act(() => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    await act(() => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(3));
    expect(result.current.hasNextPage).toBe(false);
    const uids = result.current.data!.pages.flatMap((p) => p.messages.map((m) => m.uid));
    expect(uids).toEqual(Array.from({ length: TOTAL }, (_, i) => uidAt(i)));
  });
});
