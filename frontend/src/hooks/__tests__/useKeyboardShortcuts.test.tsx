import { renderHook, act } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const { mockUiState, mockSearchData } = vi.hoisted(() => ({
  mockUiState: {
    activeFolder: "INBOX",
    selectedMessageUid: null as number | null,
    searchActive: false,
    searchQuery: "",
    searchSortOrder: "date_desc" as const,
    selectMessage: vi.fn(),
    setActiveFolder: vi.fn(),
    setSearchActive: vi.fn(),
    clearSearch: vi.fn(),
    setShortcutsOpen: vi.fn(),
    setCommandPaletteOpen: vi.fn(),
    setKeyboardNav: vi.fn(),
    readingPane: "right" as "right" | "bottom" | "off",
    viewMode: "mail" as "mail" | "settings",
    setSettingsTab: vi.fn(),
  },
  mockSearchData: {
    results: [],
  },
}));

vi.mock("@/stores/useUiStore", () => {
  const useUiStore = (selector: (state: typeof mockUiState) => unknown) => selector(mockUiState);
  useUiStore.getState = () => mockUiState;
  return { useUiStore };
});

vi.mock("@/hooks/useMessages", () => ({
  useMessage: vi.fn().mockReturnValue({ data: null }),
  useUpdateFlags: () => ({ mutate: vi.fn() }),
  useMoveMessage: () => ({ mutate: vi.fn() }),
  useDeleteMessage: () => ({ mutate: vi.fn() }),
  useMessages: () => ({ data: { pages: [] } }),
}));

vi.mock("@/hooks/useSearch", () => ({
  useSearch: () => mockSearchData,
}));

vi.mock("@/hooks/useIdentities", () => ({
  useIdentities: () => ({ data: [] }),
}));

vi.mock("@/hooks/useReplyIdentity", () => ({
  useReplyIdentity: () => () => null,
}));

import { useKeyboardShortcuts } from "../useKeyboardShortcuts";

describe("useKeyboardShortcuts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
    mockUiState.setSearchActive.mockClear();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("focuses search without activating empty search", () => {
    const searchInput = document.createElement("input");
    searchInput.setAttribute("data-search-input", "");
    document.body.appendChild(searchInput);

    renderHook(() => useKeyboardShortcuts());

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }));
      vi.runAllTimers();
    });

    expect(document.activeElement).toBe(searchInput);
    expect(mockUiState.setSearchActive).not.toHaveBeenCalled();
  });

  it("in Settings, / and Ctrl+K focus the settings search, not the mail search", () => {
    const mailSearch = document.createElement("input");
    mailSearch.setAttribute("data-search-input", "");
    const settingsSearch = document.createElement("input");
    settingsSearch.setAttribute("data-settings-search", "");
    // jsdom does no layout: make the field count as shown.
    Object.defineProperty(settingsSearch, "offsetParent", { get: () => document.body });
    document.body.append(mailSearch, settingsSearch);
    mockUiState.viewMode = "settings";
    try {
      renderHook(() => useKeyboardShortcuts());

      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "/" }));
      });
      expect(document.activeElement).toBe(settingsSearch);

      settingsSearch.blur();
      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));
        vi.runAllTimers();
      });
      expect(document.activeElement).toBe(settingsSearch);
      expect(mockUiState.setSettingsTab).not.toHaveBeenCalled();
    } finally {
      mockUiState.viewMode = "mail";
    }
  });

  it("arrow keys blur search input and navigate, j/k allow typing", () => {
    const searchInput = document.createElement("input");
    searchInput.setAttribute("data-search-input", "");
    document.body.appendChild(searchInput);
    searchInput.focus();

    expect(document.activeElement).toBe(searchInput);

    mockUiState.searchActive = true;
    mockUiState.searchQuery = "world";

    renderHook(() => useKeyboardShortcuts());

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "j" }));
    });

    expect(document.activeElement).toBe(searchInput);

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "k" }));
    });

    expect(document.activeElement).toBe(searchInput);

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    });

    expect(document.activeElement).not.toBe(searchInput);

    mockUiState.searchActive = false;
    mockUiState.searchQuery = "";
    document.body.removeChild(searchInput);
  });

  it("Escape without a reading pane goes back from the open message to the search results", () => {
    mockUiState.readingPane = "off";
    mockUiState.selectedMessageUid = 7;
    mockUiState.searchActive = true;
    mockUiState.searchQuery = "world";
    mockUiState.selectMessage.mockClear();
    mockUiState.clearSearch.mockClear();

    renderHook(() => useKeyboardShortcuts());
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    expect(mockUiState.selectMessage).toHaveBeenCalledWith(null);
    expect(mockUiState.clearSearch).not.toHaveBeenCalled();

    mockUiState.readingPane = "right";
    mockUiState.selectedMessageUid = null;
    mockUiState.searchActive = false;
    mockUiState.searchQuery = "";
  });

  it("Escape with a reading pane still clears the search first", () => {
    mockUiState.readingPane = "right";
    mockUiState.selectedMessageUid = 7;
    mockUiState.searchActive = true;
    mockUiState.searchQuery = "world";
    mockUiState.selectMessage.mockClear();
    mockUiState.clearSearch.mockClear();

    renderHook(() => useKeyboardShortcuts());
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    expect(mockUiState.clearSearch).toHaveBeenCalled();
    expect(mockUiState.selectMessage).not.toHaveBeenCalled();

    mockUiState.selectedMessageUid = null;
    mockUiState.searchActive = false;
    mockUiState.searchQuery = "";
  });
});
