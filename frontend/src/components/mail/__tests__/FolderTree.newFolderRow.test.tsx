import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Folder, FolderId } from "@/types/folder";
import { useUiStore } from "@/stores/useUiStore";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiGet: vi.fn(() => new Promise(() => {})),
}));

const folder = (name: string, unread = 0): Folder => ({
  id: `id-${name}` as FolderId,
  name,
  delimiter: "/",
  attributes: [],
  is_subscribed: true,
  total_count: unread,
  unread_count: unread,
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
import { UNREAD_BADGE_CLASS } from "../UnreadBadge";

function renderTree(list: Folder[]) {
  folders = list;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(["folders"], { folders: list });
  render(createElement(QueryClientProvider, { client: queryClient }, createElement(FolderTree)));
}

/**
 * The layout that places a row's icon and name: the row's left padding, the
 * chevron or spacer in front, and the classes of the box holding icon and
 * name. jsdom has no layout, so equal structure stands in for equal x.
 */
function iconColumn(row: HTMLElement) {
  const lead = row.firstElementChild as HTMLElement;
  const content = lead.nextElementSibling as HTMLElement;
  return {
    paddingLeft: row.style.paddingLeft,
    lead: lead.className.split(" ").filter((c) => c.startsWith("size-") || c === "shrink-0").sort(),
    content: content.className.split(" ").filter((c) => /^(gap-|pr-|py-|text-sm$|flex$|items-center$)/.test(c)).sort(),
    iconFirst: content.firstElementChild?.tagName.toLowerCase(),
  };
}

/** The row (indent box) of the top-level folder shown as `label`. */
function folderRow(label: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${label}`) }).parentElement as HTMLElement;
}

describe("FolderTree: New folder row", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useUiStore.setState({ activeFolder: "INBOX", activeYear: null, activeSource: null, searchQuery: "", searchActive: false });
  });

  it("lines up with the top-level folders in a flat list", () => {
    renderTree([folder("INBOX", 3), folder("Sent"), folder("Work")]);
    const row = screen.getByTestId("new-folder-row");
    expect(row.textContent).toBe("New folder");
    expect(row.className).toContain("text-muted-foreground");
    expect(iconColumn(row)).toEqual(iconColumn(folderRow("Work")));
    expect(iconColumn(row)).toEqual(iconColumn(folderRow("Inbox")));
  });

  it("lines up with the top-level folders when some have subfolders", () => {
    renderTree([folder("INBOX"), folder("Projects"), folder("Projects/Rome"), folder("Work")]);
    const row = screen.getByTestId("new-folder-row");
    // A parent (chevron in front) and a leaf (spacer in front) alike.
    expect(iconColumn(row)).toEqual(iconColumn(folderRow("Projects")));
    expect(iconColumn(row)).toEqual(iconColumn(folderRow("Work")));
    // Not the subfolder's deeper indent.
    expect(iconColumn(row).paddingLeft).not.toBe(iconColumn(folderRow("Rome")).paddingLeft);
  });

  it("uses the shared unread pill for folder counts", () => {
    renderTree([folder("INBOX", 3)]);
    const badge = screen.getByText("3");
    expect(badge.hasAttribute("data-unread-badge")).toBe(true);
    for (const cls of UNREAD_BADGE_CLASS.split(" ")) expect(badge.classList.contains(cls), cls).toBe(true);
  });
});
