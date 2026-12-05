import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "@/stores/useUiStore";
import { SettingsPanel } from "../SettingsPanel";

vi.mock("@/hooks/usePgp", () => ({ useServerCapability: (cap: string) => cap === "pgp" }));

// The tabs themselves are tested on their own; here they are placeholders
// with the row a search result points to.
vi.mock("../AppearanceSettings", () => ({ AppearanceSettings: () => <div id="setting-theme">Appearance tab</div> }));
vi.mock("../SecuritySettings", () => ({ SecuritySettings: () => <div id="setting-authenticator">Security tab</div> }));
vi.mock("../VacationSettings", () => ({ VacationSettings: () => <div id="setting-vacation">Vacation tab</div> }));

function renderPanel() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsPanel />
    </QueryClientProvider>,
  );
}

const sidebarSearch = () => screen.getAllByRole("combobox", { name: "Search settings" })[0];

describe("SettingsPanel", () => {
  beforeEach(() => {
    act(() => {
      useUiStore.getState().setViewMode("settings");
      useUiStore.getState().setSettingsTab("");
    });
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("groups the tabs and opens the first one on a wide screen", () => {
    renderPanel();
    for (const group of ["General", "Accounts", "Mail", "Calendar", "Security & status"]) {
      expect(screen.getAllByText(group).length).toBeGreaterThan(0);
    }
    expect(screen.getAllByRole("button", { name: "PGP keys" }).length).toBeGreaterThan(0);
    expect(screen.getByText("Appearance tab")).toBeDefined();
  });

  it("filters to matching settings and opens the chosen one with Enter", async () => {
    renderPanel();
    fireEvent.change(sidebarSearch(), { target: { value: "totp" } });
    expect(screen.getAllByRole("option")[0].textContent).toContain("Security › Authenticator app");
    fireEvent.keyDown(sidebarSearch(), { key: "Enter" });
    expect(useUiStore.getState().settingsTab).toBe("security");
    // Scrolled to and flashed once the tab has drawn the row.
    await waitFor(() => expect(document.getElementById("setting-authenticator")?.classList.contains("settings-flash")).toBe(true));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    // The search is cleared again.
    expect((sidebarSearch() as HTMLInputElement).value).toBe("");
  });

  it("moves through results with the arrows and clears with Escape", () => {
    renderPanel();
    const input = sidebarSearch();
    fireEvent.change(input, { target: { value: "out of office" } });
    const options = () => screen.getAllByRole("option");
    expect(options()[0].getAttribute("aria-selected")).toBe("true");
    fireEvent.change(input, { target: { value: "sign" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(options()[1].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(input, { key: "Escape" });
    expect((input as HTMLInputElement).value).toBe("");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("says so when nothing matches", () => {
    renderPanel();
    fireEvent.change(sidebarSearch(), { target: { value: "xyzzy" } });
    expect(screen.getByText(/No settings match/)).toBeDefined();
  });

  it("goes back from a tab to the list of tabs, then out of Settings", () => {
    act(() => useUiStore.getState().setSettingsTab("vacation"));
    renderPanel();
    expect(screen.getByRole("heading", { name: "Vacation" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(useUiStore.getState().settingsTab).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(useUiStore.getState().viewMode).toBe("mail");
  });
});
