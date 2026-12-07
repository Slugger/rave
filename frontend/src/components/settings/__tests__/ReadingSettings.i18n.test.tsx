import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { ReadingSettings } from "../ReadingSettings";
import { ChangePasswordCard } from "../ChangePasswordCard";
import { useUiStore } from "@/stores/useUiStore";

const updatePrefs = vi.fn();
const { quickFilters } = vi.hoisted(() => ({ quickFilters: { value: null as string | null } }));
vi.mock("@/hooks/useDisplayPreferences", () => ({
  useDisplayPreferences: () => ({
    data: { reading_pane: "right", conversation_view: true, mark_read_delay: 0, quick_filters: quickFilters.value },
    isLoading: false,
  }),
  useUpdateDisplayPreferences: () => ({ mutate: updatePrefs }),
}));
vi.mock("@/hooks/usePgp", () => ({ useServerCapability: (cap: string) => cap === "avatars" }));
vi.mock("@/hooks/useLayoutPrefs", () => ({
  useLayoutPrefs: () => ({ setReadingPane: vi.fn(), setConversationView: vi.fn(), setMarkReadDelay: vi.fn() }),
}));
vi.mock("@/hooks/usePassword", () => ({
  useChangePassword: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

describe("settings in Swedish", () => {
  it("Reading tab", () => {
    renderWithIntl(<ReadingSettings />, { locale: "sv" });
    expect(screen.getByText("Läsfönster")).toBeDefined();
    expect(screen.getByText("Konversationsvy")).toBeDefined();
    expect(screen.getByText("När det öppnas")).toBeDefined();
    expect(screen.getByText("5 s")).toBeDefined();
    expect(screen.getByText("Aldrig")).toBeDefined();
    expect(screen.getByText("Visa arkivet per år")).toBeDefined();
  });

  it("archive by year is on by default and switches off", () => {
    renderWithIntl(<ReadingSettings />);
    const toggle = screen.getByRole("switch", { name: "Show the archive by year" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(updatePrefs).toHaveBeenCalledWith({ archive_by_year: false });
  });

  it("the shortcut set is a choice saved with the account", () => {
    renderWithIntl(<ReadingSettings />);
    const select = screen.getByRole("combobox", { name: "Shortcut set" }) as HTMLSelectElement;
    expect(select.value).toBe("gmail");
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["Gmail", "Outlook", "Thunderbird", "Off"]);
    fireEvent.change(select, { target: { value: "thunderbird" } });
    expect(updatePrefs).toHaveBeenCalledWith({ keyboard_shortcuts: "thunderbird" });
    expect(useUiStore.getState().shortcutPreset).toBe("thunderbird");
  });

  it("quick filters: all chips by default, the row switched off or a chip left out is saved", () => {
    renderWithIntl(<ReadingSettings />);
    const toggle = screen.getByRole("switch", { name: "Quick filters" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
    expect(["Unread", "Starred", "Attachments"].map((n) => box(n).checked)).toEqual([true, true, true]);
    fireEvent.click(box("Starred"));
    expect(updatePrefs).toHaveBeenLastCalledWith({ quick_filters: "unread,attachments" });
    fireEvent.click(toggle);
    expect(updatePrefs).toHaveBeenLastCalledWith({ quick_filters: "" });
  });

  it("quick filters switched off: no chips to tick; on again is all of them", () => {
    quickFilters.value = "";
    try {
      renderWithIntl(<ReadingSettings />);
      const toggle = screen.getByRole("switch", { name: "Quick filters" });
      expect(toggle.getAttribute("aria-checked")).toBe("false");
      expect(screen.queryByRole("checkbox", { name: "Unread" })).toBeNull();
      fireEvent.click(toggle);
      expect(updatePrefs).toHaveBeenLastCalledWith({ quick_filters: null });
    } finally {
      quickFilters.value = null;
    }
  });

  it("quick filters: a subset is ticked as saved, and the last chip ticked again is the default", () => {
    quickFilters.value = "unread,attachments";
    try {
      renderWithIntl(<ReadingSettings />);
      const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
      expect(["Unread", "Starred", "Attachments"].map((n) => box(n).checked)).toEqual([true, false, true]);
      fireEvent.click(box("Starred"));
      expect(updatePrefs).toHaveBeenLastCalledWith({ quick_filters: null });
    } finally {
      quickFilters.value = null;
    }
  });

  it("Reading tab in English keeps its wording", () => {
    renderWithIntl(<ReadingSettings />);
    expect(screen.getByText("On open")).toBeDefined();
    expect(screen.getByText("5s")).toBeDefined();
    expect(screen.getByText("Never")).toBeDefined();
  });

  it("password card uses Swedish plurals", () => {
    renderWithIntl(<ChangePasswordCard passkeyCount={2} passkeyOnly={false} />, { locale: "sv" });
    screen.getByRole("button", { name: "Byt lösenord" }).click();
    return screen.findByText(/Dina 2 nycklar är kopplade/).then((el) => expect(el).toBeDefined());
  });
});
