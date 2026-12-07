import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockApiGet } = vi.hoisted(() => ({ mockApiGet: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiGet: mockApiGet, apiPost: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn() }));
vi.mock("@/lib/ws-context", () => ({ useWsStatus: () => ({ status: "connected", failCount: 0 }) }));

import { QuickFilterChips } from "../QuickFilterChips";
import { useMessages } from "@/hooks/useMessages";
import { useListScope } from "@/hooks/useFolderSources";
import { useUiStore } from "@/stores/useUiStore";
import { viewToHash, DEFAULT_VIEW } from "@/lib/urlState";

const FOLDERS = { folders: [{ id: "id-INBOX", name: "INBOX", delimiter: "/", attributes: [], is_subscribed: true, total_count: 0, unread_count: 0, recent_messages: [] }] };

describe("quick filter chips", () => {
  beforeEach(() => useUiStore.getState().setActiveFolder("INBOX"));
  afterEach(() => mockApiGet.mockReset());

  it("toggle the filters on and off, and one button clears them", () => {
    render(createElement(QuickFilterChips));
    const chip = (name: string) => screen.getByRole("button", { name });
    expect(screen.getByRole("toolbar", { name: "Quick filters" })).toBeDefined();
    expect(["Unread", "Starred", "Attachments"].map((n) => chip(n).getAttribute("aria-pressed"))).toEqual(["false", "false", "false"]);
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();

    fireEvent.click(chip("Attachments"));
    fireEvent.click(chip("Unread"));
    expect(useUiStore.getState().listFilters).toEqual(["unread", "attachments"]);
    expect(chip("Unread").getAttribute("aria-pressed")).toBe("true");
    expect(chip("Starred").getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(chip("Unread"));
    expect(useUiStore.getState().listFilters).toEqual(["attachments"]);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(useUiStore.getState().listFilters).toEqual([]);
  });

  it("are kept in the URL with the account shown", () => {
    const s = useUiStore.getState();
    s.setActiveSource("INBOX", "3");
    useUiStore.getState().toggleListFilter("flagged");
    const st = useUiStore.getState();
    expect(viewToHash({ ...DEFAULT_VIEW, folder: st.activeFolder, source: st.activeSource, filters: st.listFilters })).toBe(
      "#/mail/INBOX?source=3&filter=flagged",
    );
  });

  it("filter the list on the server, a new list per combination", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["folders"], FOLDERS);
    mockApiGet.mockImplementation((path: string) =>
      Promise.resolve(path === "/folders" ? FOLDERS : { messages: [], total_count: 0, page: 0, per_page: 50, syncing: false }),
    );
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
    useUiStore.getState().setActiveSource("INBOX", "direct");
    const { rerender } = renderHook(() => useMessages("INBOX", useListScope()), { wrapper });
    await waitFor(() => expect(mockApiGet).toHaveBeenCalledWith("/folders/id-INBOX/messages?page=0&per_page=50&source=direct"));

    useUiStore.getState().toggleListFilter("unread");
    rerender();
    await waitFor(() =>
      expect(mockApiGet).toHaveBeenCalledWith("/folders/id-INBOX/messages?page=0&per_page=50&source=direct&unread=1"),
    );
    expect(queryClient.getQueryData(["messages", "INBOX", "view", "|direct|unread"])).toBeDefined();
  });
});
