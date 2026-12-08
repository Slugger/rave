import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Folder, FolderId } from "@/types/folder";
import { useUiStore } from "@/stores/useUiStore";

const { mockApiGet, mockApiPost } = vi.hoisted(() => ({ mockApiGet: vi.fn(), mockApiPost: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiGet: mockApiGet,
  apiPost: mockApiPost,
}));

const folder = (name: string, delimiter: string | null, attributes: string[] = []): Folder => ({
  id: `id-${name}` as FolderId,
  name,
  delimiter,
  attributes,
  is_subscribed: true,
  total_count: 0,
  unread_count: 0,
  recent_messages: [],
});

let folders: Folder[] = [];

vi.mock("@/hooks/useFolders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useFolders")>()),
  useFolders: () => ({ data: { folders }, isLoading: false, isError: false, refetch: vi.fn() }),
}));
vi.mock("@/hooks/useQuota", () => ({ useQuota: () => ({ data: undefined }) }));
vi.mock("@/hooks/usePgp", () => ({ useServerCapability: () => false }));
vi.mock("@/hooks/useMessages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useMessages")>()),
  useMoveMessage: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/components/accounts/AccountSwitcher", () => ({ AccountSwitcher: () => null }));
vi.mock("@/components/mail/TagSection", () => ({ TagSection: () => null }));
vi.mock("@/components/mail/SavedSearchSection", () => ({ SavedSearchSection: () => null }));
vi.mock("@/components/shared/OutboxFolderRow", () => ({ OutboxFolderRow: () => null }));

import { FolderTree } from "../FolderTree";

function renderTree(list: Folder[]) {
  folders = list;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(["folders"], { folders: list });
  render(createElement(QueryClientProvider, { client: queryClient }, createElement(FolderTree)));
}

/** Right-click the folder row showing `label`. */
function openMenu(label: string) {
  fireEvent.contextMenu(screen.getByRole("button", { name: label }));
}

/** Close the open menu and wait for it to leave. */
async function closeMenu() {
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("button", { name: "Mark all as read" })).toBeNull());
}

/** Pick "New subfolder…", type `name` and create. */
async function createSubfolder(label: string, name: string) {
  openMenu(label);
  fireEvent.click(screen.getByRole("button", { name: "New subfolder…" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText(`New folder in ${label}`)).toBeTruthy();
  fireEvent.change(within(dialog).getByPlaceholderText("Folder name"), { target: { value: name } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
}

describe("FolderTree: new subfolder", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useUiStore.setState({ activeFolder: "INBOX", activeYear: null, activeSource: null, searchQuery: "", searchActive: false });
    mockApiGet.mockImplementation(() => new Promise(() => {}));
    mockApiPost.mockResolvedValue({ status: "created" });
  });
  afterEach(() => {
    mockApiGet.mockReset();
    mockApiPost.mockReset();
  });

  it("offers it on folders that can have children, not on \\NoInferiors ones", async () => {
    renderTree([folder("INBOX", "/"), folder("Projects", "/"), folder("Flat", "/", ["\\NoInferiors"])]);

    openMenu("Projects");
    expect(screen.getByRole("button", { name: "New subfolder…" })).toBeTruthy();
    await closeMenu();
    // The inbox can have subfolders too (Dovecot).
    openMenu("Inbox");
    expect(screen.getByRole("button", { name: "New subfolder…" })).toBeTruthy();
    await closeMenu();

    openMenu("Flat");
    expect(screen.getByRole("button", { name: "Mark all as read" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New subfolder…" })).toBeNull();
  });

  it("creates parent/name with only the new part encoded, then opens the parent and goes to it", async () => {
    // The parent's own name is already IMAP UTF-7 ("Kvitton Å" = "Kvitton &AMU-").
    renderTree([folder("INBOX", "/"), folder("Kvitton &AMU-", "/"), folder("Kvitton &AMU-/2025", "/")]);
    // Collapsed earlier: its child is hidden.
    fireEvent.click(screen.getByRole("button", { name: "Collapse folder" }));
    expect(screen.queryByRole("button", { name: "2025" })).toBeNull();

    await createSubfolder("Kvitton Å", "Årsvis");

    await waitFor(() =>
      expect(mockApiPost).toHaveBeenCalledWith("/folders", { name: "Kvitton &AMU-/&AMU-rsvis" }),
    );
    await waitFor(() => expect(useUiStore.getState().activeFolder).toBe("Kvitton &AMU-/&AMU-rsvis"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Collapse folder" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "2025" })).toBeTruthy();
  });

  it("uses the server's delimiter, and refuses a name containing it", async () => {
    renderTree([folder("INBOX", "."), folder("INBOX.Lists", ".")]);

    openMenu("Inbox");
    fireEvent.click(screen.getByRole("button", { name: "New subfolder…" }));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByPlaceholderText("Folder name");
    const create = within(dialog).getByRole("button", { name: "Create" });

    fireEvent.change(input, { target: { value: "v1.2" } });
    expect(within(dialog).getByText(/can't contain “\.”/)).toBeTruthy();
    expect((create as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(input, { target: { value: "Work" } });
    fireEvent.click(create);
    await waitFor(() => expect(mockApiPost).toHaveBeenCalledWith("/folders", { name: "INBOX.Work" }));
  });

  it("is not offered when the server has no hierarchy delimiter", () => {
    renderTree([folder("INBOX", null), folder("Flat", null)]);
    openMenu("Flat");
    expect(screen.queryByRole("button", { name: "New subfolder…" })).toBeNull();
  });
});
