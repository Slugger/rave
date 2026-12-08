import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";

const { mockUiState } = vi.hoisted(() => ({
  mockUiState: {
    sidebarWidth: 200,
    messageListWidth: 420,
    messageListHeight: 300,
    selectedMessageUid: null as number | null,
    searchActive: false,
    searchQuery: "",
    readingPane: "right" as "right" | "bottom" | "off",
    effectiveAnimationMode: "off" as "rich" | "medium" | "subtle" | "off",
    mobilePanelView: "list" as "sidebar" | "list" | "reading",
    setSidebarWidth: vi.fn(),
    setMessageListWidth: vi.fn(),
    setMessageListHeight: vi.fn(),
    selectMessage: vi.fn(),
    closeMessage: vi.fn(),
    setMobilePanelView: vi.fn((view: "sidebar" | "list" | "reading") => {
      mockUiState.mobilePanelView = view;
    }),
  },
}));

vi.mock("@/stores/useUiStore", () => {
  const useUiStore = (selector: (state: typeof mockUiState) => unknown) => selector(mockUiState);
  useUiStore.getState = () => mockUiState;
  return { useUiStore };
});

vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => false }));
// The compact desktop layout (a foldable's inner screen, a small tablet).
vi.mock("@/hooks/useMediaQuery", () => ({ useIsCompactDesktop: () => true }));
vi.mock("@/components/mail/SearchBar", () => ({ SearchBar: () => <div data-testid="search-bar" /> }));
vi.mock("@/components/mail/SearchResults", () => ({ SearchResults: () => <div data-testid="search-results" /> }));
vi.mock("@/components/mail/MessageActionBar", () => ({
  MessageActionBar: () => <div data-testid="message-action-bar" />,
}));

import { ThreePanelLayout } from "../ThreePanelLayout";

function renderLayout() {
  return render(
    <ThreePanelLayout
      sidebar={<div data-testid="sidebar" />}
      messageList={<div data-testid="message-list" />}
      readingPane={<div data-testid="reading-pane" />}
    />,
  );
}

describe("ThreePanelLayout in the compact desktop layout", () => {
  beforeEach(() => {
    mockUiState.readingPane = "right";
    mockUiState.selectedMessageUid = 4;
    mockUiState.mobilePanelView = "list";
    mockUiState.setMobilePanelView.mockClear();
  });

  it("two columns: the folder tree is a closed drawer, the list and the pane side by side", () => {
    renderLayout();
    const drawer = screen.getByTestId("folder-drawer");
    expect(drawer.contains(screen.getByTestId("sidebar"))).toBe(true);
    expect(drawer.hasAttribute("inert")).toBe(true);
    expect(drawer.style.transform).toBe("translateX(-100%)");
    expect(screen.getByTestId("message-list")).toBeTruthy();
    expect(screen.getByTestId("reading-pane")).toBeTruthy();
    // Only the list | pane divider; no sidebar | list one.
    expect(screen.getAllByLabelText("Resize panel (arrow keys)")).toHaveLength(1);
  });

  it("the list keeps at least 300px", () => {
    mockUiState.messageListWidth = 200;
    renderLayout();
    const list = screen.getByTestId("message-list").closest("main")!;
    expect(list.style.width).toBe("300px");
    mockUiState.messageListWidth = 420;
  });

  it("the button before the search opens the drawer; the backdrop and Escape close it", () => {
    const { rerender } = renderLayout();
    fireEvent.click(screen.getByLabelText("Open folders"));
    expect(mockUiState.setMobilePanelView).toHaveBeenLastCalledWith("sidebar");
    const again = (
      <ThreePanelLayout
        sidebar={<div data-testid="sidebar" />}
        messageList={<div data-testid="message-list" />}
        readingPane={<div data-testid="reading-pane" />}
      />
    );
    act(() => rerender(again));
    const drawer = screen.getByTestId("folder-drawer");
    expect(drawer.hasAttribute("inert")).toBe(false);
    expect(drawer.style.transform).toBe("translateX(0%)");
    expect(screen.getByLabelText("Open folders").getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByTestId("folder-drawer-backdrop"));
    expect(mockUiState.setMobilePanelView).toHaveBeenLastCalledWith("list");
    mockUiState.mobilePanelView = "sidebar";
    act(() => rerender(again));
    fireEvent.keyDown(screen.getByTestId("sidebar"), { key: "Escape" });
    expect(mockUiState.setMobilePanelView).toHaveBeenLastCalledWith("list");
  });
});
