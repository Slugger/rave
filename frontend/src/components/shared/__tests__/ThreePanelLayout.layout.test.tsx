import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
  },
}));

vi.mock("@/stores/useUiStore", () => {
  const useUiStore = (selector: (state: typeof mockUiState) => unknown) => selector(mockUiState);
  useUiStore.getState = () => mockUiState;
  return { useUiStore };
});

vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => false }));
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

describe("ThreePanelLayout reading pane positions", () => {
  beforeEach(() => {
    mockUiState.selectedMessageUid = null;
    mockUiState.messageListHeight = 300;
    mockUiState.setMessageListHeight.mockReset();
    mockUiState.selectMessage.mockReset();
    mockUiState.closeMessage.mockReset();
  });

  it("right: list and reading pane side by side", () => {
    mockUiState.readingPane = "right";
    mockUiState.selectedMessageUid = 4;
    renderLayout();
    expect(screen.getByTestId("message-list")).toBeTruthy();
    expect(screen.getByTestId("reading-pane")).toBeTruthy();
    expect(screen.queryByTestId("three-panel-list-top")).toBeNull();
    expect(screen.queryByLabelText("Back to list")).toBeNull();
  });

  it("bottom: the list on top at the remembered height, the message below", () => {
    mockUiState.readingPane = "bottom";
    mockUiState.selectedMessageUid = 4;
    renderLayout();
    const top = screen.getByTestId("three-panel-list-top");
    expect(top.style.height).toBe("300px");
    expect(top.contains(screen.getByTestId("message-list"))).toBe(true);
    const bottom = screen.getByTestId("three-panel-reading-bottom");
    expect(bottom.contains(screen.getByTestId("reading-pane"))).toBe(true);
    expect(bottom.contains(screen.getByTestId("message-action-bar"))).toBe(true);
  });

  it("bottom: the divider moves with the up and down arrow keys", () => {
    mockUiState.readingPane = "bottom";
    renderLayout();
    const handles = screen.getAllByRole("button", { name: "Resize panel (arrow keys)" });
    // The second handle is the one between list and message.
    const divider = handles[1];
    fireEvent.keyDown(divider, { key: "ArrowDown" });
    expect(mockUiState.setMessageListHeight).toHaveBeenLastCalledWith(316);
    fireEvent.keyDown(divider, { key: "ArrowUp", shiftKey: true });
    expect(mockUiState.setMessageListHeight).toHaveBeenLastCalledWith(236);
    fireEvent.keyDown(divider, { key: "ArrowLeft" });
    expect(mockUiState.setMessageListHeight).toHaveBeenCalledTimes(2);
  });

  it("off: only the list until a message is opened", () => {
    mockUiState.readingPane = "off";
    renderLayout();
    expect(screen.getByTestId("message-list")).toBeTruthy();
    expect(screen.queryByTestId("reading-pane")).toBeNull();
    expect(screen.queryByTestId("message-action-bar")).toBeNull();
  });

  it("off: an opened message covers the list, with a way back", () => {
    mockUiState.readingPane = "off";
    mockUiState.selectedMessageUid = 4;
    renderLayout();
    const full = screen.getByTestId("three-panel-reading-full");
    expect(full.contains(screen.getByTestId("reading-pane"))).toBe(true);
    // The list stays (keeps its scroll position) but cannot be used under it.
    const list = screen.getByTestId("message-list");
    expect(list.closest("main")?.hasAttribute("inert")).toBe(true);
    fireEvent.click(screen.getByLabelText("Back to list"));
    expect(mockUiState.closeMessage).toHaveBeenCalled();
  });
});
