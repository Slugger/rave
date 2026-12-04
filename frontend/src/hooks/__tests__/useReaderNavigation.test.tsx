import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  ui: {
    activeFolder: "INBOX",
    activeTagId: null as string | null,
    selectedMessageUid: 2 as number | null,
    searchActive: false,
    searchQuery: "",
    searchSortOrder: "date_desc",
    setActiveFolder: vi.fn(),
    selectMessage: vi.fn(),
  },
  folder: [] as { uid: number; folder_name: string }[],
  tag: [] as { uid: number; folder_name: string }[],
  search: [] as { uid: number; folder_name: string }[],
}));

vi.mock("@/stores/useUiStore", () => {
  const useUiStore = (sel: (s: typeof m.ui) => unknown) => sel(m.ui);
  useUiStore.getState = () => m.ui;
  return { useUiStore };
});
vi.mock("@/hooks/useMessages", () => ({
  useMessages: (folder: string) => ({ data: folder ? { pages: [{ messages: m.folder }] } : undefined }),
}));
vi.mock("@/hooks/useTags", () => ({
  useTagMessages: (id: string | null) => ({ data: id ? { messages: m.tag } : undefined }),
}));
vi.mock("@/hooks/useSearch", () => ({
  useSearch: (q: string) => ({ data: q ? { pages: [{ results: m.search }] } : undefined }),
}));

import { useReaderNavigation } from "../useReaderNavigation";

const rows = (folder: string, ...uids: number[]) => uids.map((uid) => ({ uid, folder_name: folder }));

describe("useReaderNavigation", () => {
  beforeEach(() => {
    Object.assign(m.ui, { activeFolder: "INBOX", activeTagId: null, selectedMessageUid: 2, searchActive: false, searchQuery: "" });
    m.ui.setActiveFolder.mockClear();
    m.ui.selectMessage.mockClear();
    m.folder = rows("INBOX", 3, 2, 1);
  });

  it("next is the row below, previous the row above (k / j)", () => {
    const { result } = renderHook(() => useReaderNavigation());
    expect(result.current.next).toEqual({ folder: "INBOX", uid: 1 });
    expect(result.current.previous).toEqual({ folder: "INBOX", uid: 3 });
    act(() => result.current.open(result.current.next!));
    expect(m.ui.selectMessage).toHaveBeenCalledWith(1);
    expect(m.ui.setActiveFolder).not.toHaveBeenCalled();
  });

  it("nothing past the ends of the list", () => {
    m.ui.selectedMessageUid = 1;
    const { result } = renderHook(() => useReaderNavigation());
    expect(result.current.next).toBeNull();
    expect(result.current.previous).toEqual({ folder: "INBOX", uid: 2 });
  });

  it("follows search results across folders", () => {
    Object.assign(m.ui, { searchActive: true, searchQuery: "hello", activeFolder: "Archive", selectedMessageUid: 5 });
    m.search = [...rows("INBOX", 5), ...rows("Archive", 5), ...rows("Sent", 8)];
    const { result } = renderHook(() => useReaderNavigation());
    // uid 5 in Archive (the open one), not uid 5 in INBOX.
    expect(result.current.previous).toEqual({ folder: "INBOX", uid: 5 });
    expect(result.current.next).toEqual({ folder: "Sent", uid: 8 });
    act(() => result.current.open(result.current.next!));
    expect(m.ui.setActiveFolder).toHaveBeenCalledWith("Sent");
    expect(m.ui.selectMessage).toHaveBeenCalledWith(8);
  });

  it("follows a tag's list", () => {
    Object.assign(m.ui, { activeTagId: "t1", selectedMessageUid: 4 });
    m.tag = [...rows("INBOX", 4), ...rows("Archive", 6)];
    const { result } = renderHook(() => useReaderNavigation());
    expect(result.current.next).toEqual({ folder: "Archive", uid: 6 });
    expect(result.current.previous).toBeNull();
  });
});
