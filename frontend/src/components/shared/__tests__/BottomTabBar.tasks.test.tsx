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
vi.mock("@/hooks/useMobileNav", () => ({ useMobileNav: () => ({ navigateTo: vi.fn() }) }));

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
});
