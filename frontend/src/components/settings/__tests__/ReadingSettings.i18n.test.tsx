import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { ReadingSettings } from "../ReadingSettings";
import { ChangePasswordCard } from "../ChangePasswordCard";
import { useUiStore } from "@/stores/useUiStore";

const updatePrefs = vi.fn();
vi.mock("@/hooks/useDisplayPreferences", () => ({
  useDisplayPreferences: () => ({
    data: { reading_pane: "right", conversation_view: true, mark_read_delay: 0 },
    isLoading: false,
  }),
  useUpdateDisplayPreferences: () => ({ mutate: updatePrefs }),
}));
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
