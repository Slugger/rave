import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "@/stores/useUiStore";

const swipe = vi.hoisted(() => ({ archiveOpen: vi.fn(async () => {}), archive: "Arkiv" as string | null }));
vi.mock("@/hooks/useSwipeActions", () => ({
  useSwipeActions: () => ({ folders: { archive: swipe.archive, trash: "Trash", spam: "Junk", snoozed: null }, run: vi.fn(), archiveOpen: swipe.archiveOpen }),
}));
const move = vi.hoisted(() => vi.fn());
const detail = { uid: 7, subject: "Hello", from_address: "a@example.com", to_addresses: [], cc_addresses: [], date: "", text: "", html: null, raw_headers: "" };
vi.mock("@/hooks/useMessages", () => ({
  useMessage: () => ({ data: detail }),
  useMessages: () => ({ data: undefined }),
  useDeleteMessage: () => ({ mutate: vi.fn() }),
  useMoveMessage: () => ({ mutate: move }),
}));
vi.mock("@/hooks/useReplyToOpenMessage", () => ({ useReplyToOpenMessage: () => null }));
vi.mock("@/hooks/useSnooze", () => ({ useSnoozedFolder: () => null }));
vi.mock("@/components/mail/SnoozeMenu", () => ({ SnoozePicker: () => null, useSnoozeWithUndo: () => vi.fn(), useUnsnoozeNow: () => vi.fn() }));
vi.mock("@/components/mail/SearchBar", () => ({ SearchBar: () => null }));
vi.mock("@/hooks/useMobileNav", () => ({ useMobileNav: () => ({ goBack: vi.fn() }) }));

import { MobileHeader } from "../MobileHeader";

describe("the phone's Archive button", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    swipe.archive = "Arkiv";
    useUiStore.setState({ activeFolder: "INBOX", selectedMessageUid: 7 });
  });

  it("archives like the toolbar: the whole conversation, into the server's archive folder", () => {
    render(<MobileHeader panel="reading" />);
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(swipe.archiveOpen).toHaveBeenCalledWith(detail, "INBOX");
    // Never a move to a folder literally named "Archive".
    expect(move).not.toHaveBeenCalled();
    expect(useUiStore.getState().selectedMessageUid).toBeNull();
  });

  it("keeps the message open when there is no archive folder (archiveOpen says so)", () => {
    swipe.archive = null;
    render(<MobileHeader panel="reading" />);
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(swipe.archiveOpen).toHaveBeenCalledWith(detail, "INBOX");
    expect(useUiStore.getState().selectedMessageUid).toBe(7);
  });
});
