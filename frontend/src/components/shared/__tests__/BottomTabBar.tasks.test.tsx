import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { useUiStore } from "@/stores/useUiStore";
import { BottomTabBar } from "../BottomTabBar";

const prefs = vi.hoisted(() => ({ mobile_nav_tabs: '["calendar","tasks"]' as string | null, mobile_compose: "fab" }));
vi.mock("@/hooks/useDisplayPreferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useDisplayPreferences")>()),
  useDisplayPreferences: () => ({ data: prefs }),
}));
const chat = vi.hoisted(() => ({ connected: false }));
vi.mock("@/hooks/useChat", () => ({ useChatConnected: () => chat.connected }));
vi.mock("@/hooks/useChatBadge", () => ({ useChatUnread: () => 0, useMarkAllChatsRead: () => ({ mutate: vi.fn(), isPending: false }), useOpenNextUnreadChat: () => () => false }));
vi.mock("@/hooks/useMobileNav", () => ({ useMobileNav: () => ({ navigateTo: vi.fn() }) }));
vi.mock("@/components/shared/CalendarNavBadge", () => ({ CalendarDot: () => null, useCalendarNavBadge: () => ({ state: null, label: "Calendar", items: [] }) }));
vi.mock("@/hooks/useNavBadges", () => ({ useMailUnread: () => 0, useMarkAllMailRead: () => ({ mutate: vi.fn(), isPending: false }), useOpenOldestUnread: () => async () => false }));

describe("bottom tabs on a phone", () => {
  it("can hold Tasks, which opens the Tasks view", () => {
    act(() => useUiStore.setState({ viewMode: "mail" }));
    renderWithIntl(<BottomTabBar />);
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Mail", "Calendar", "Tasks"]);
    fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
    expect(useUiStore.getState().viewMode).toBe("tasks");
  });

  it("is not there by default (the default tabs are unchanged)", () => {
    prefs.mobile_nav_tabs = null;
    renderWithIntl(<BottomTabBar />);
    expect(screen.queryByRole("button", { name: "Tasks" })).toBeNull();
  });

  it("has Chat right after Mail once chat is on, which opens the chat view", () => {
    prefs.mobile_nav_tabs = '["calendar"]';
    chat.connected = true;
    act(() => useUiStore.setState({ viewMode: "mail" }));
    renderWithIntl(<BottomTabBar />);
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Mail", "Chat", "Calendar"]);
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(useUiStore.getState().viewMode).toBe("chat");
    chat.connected = false;
  });
});
