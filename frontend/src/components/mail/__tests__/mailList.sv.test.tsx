import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl, setTestLocale } from "@/test/intl";
import { snoozeOptions } from "@/lib/snooze";
import { SnoozePicker } from "../SnoozeMenu";
import { MoveToFolderMenu } from "../MoveToFolderMenu";

vi.mock("@/hooks/useFolders", () => ({ useFolders: () => ({ data: { folders: [] } }) }));

describe("message list in Swedish", () => {
  it("names the snooze quick picks in Swedish", () => {
    setTestLocale("sv");
    // A Tuesday morning: every pick is offered.
    const labels = snoozeOptions(new Date(2026, 11, 1, 9, 0)).map((o) => o.label);
    expect(labels).toEqual(["Senare i dag", "I morgon", "I helgen", "Nästa vecka"]);
  });

  it("renders the snooze picker in Swedish", () => {
    renderWithIntl(<SnoozePicker onPick={() => {}} />, { locale: "sv" });
    expect(screen.getByRole("menu", { name: "Snooza till" })).toBeTruthy();
    expect(screen.getByText("Välj datum och tid")).toBeTruthy();
  });

  it("renders the move menu in Swedish", () => {
    renderWithIntl(<MoveToFolderMenu currentFolder="INBOX" onMove={() => {}} />, { locale: "sv" });
    expect(screen.getByRole("button", { name: /Flytta till/ })).toBeTruthy();
  });
});
