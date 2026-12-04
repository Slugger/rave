import { screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";

import type { Folder, FolderId } from "@/types/folder";
import { renderWithIntl, setTestLocale } from "@/test/intl";

const folder = (name: string, attributes: string[] = []): Folder => ({
  id: `id-${name}` as FolderId,
  name,
  delimiter: "/",
  attributes,
  is_subscribed: true,
  total_count: 0,
  unread_count: 0,
  recent_messages: [],
});

vi.mock("@/hooks/useFolders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useFolders")>()),
  useFolders: () => ({
    data: { folders: [folder("INBOX"), folder("Sent", ["\\Sent"]), folder("Trash", ["\\Trash"]), folder("Kvitton")] },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/useQuota", () => ({ useQuota: () => ({ data: { usage_bytes: 3 * 1024 * 1024, limit_bytes: 1024 ** 3 } }) }));
vi.mock("@/hooks/useMessages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useMessages")>()),
  useMoveMessage: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/components/accounts/AccountSwitcher", () => ({ AccountSwitcher: () => null }));
vi.mock("@/components/mail/TagSection", () => ({ TagSection: () => null }));
vi.mock("@/components/mail/SavedSearchSection", () => ({ SavedSearchSection: () => null }));
vi.mock("@/components/shared/OutboxFolderRow", () => ({ OutboxFolderRow: () => null }));

import { FolderTree, formatFolderName } from "../FolderTree";

const tree = () => createElement(QueryClientProvider, { client: new QueryClient() }, createElement(FolderTree));

describe("FolderTree in Swedish", () => {
  it("names the special folders in Swedish and keeps other folder names", () => {
    renderWithIntl(tree(), { locale: "sv" });
    expect(screen.getByRole("button", { name: "Inkorg" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Skickat" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Papperskorg" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Kvitton" })).toBeTruthy();
    expect(screen.getByText("Ny mapp")).toBeTruthy();
    // Sizes with a decimal comma.
    expect(screen.getByText("3,0 MB av 1,0 GB används")).toBeTruthy();
  });

  it("formatFolderName follows the language at call time", () => {
    expect(formatFolderName("[Gmail]/Spam")).toBe("Spam");
    setTestLocale("sv");
    expect(formatFolderName("[Gmail]/Spam")).toBe("Skräppost");
    expect(formatFolderName("INBOX")).toBe("Inkorg");
    expect(formatFolderName("Projekt")).toBe("Projekt");
  });
});
