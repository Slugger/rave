"use client";

import { useCallback, useMemo } from "react";
import { useUiStore } from "@/stores/useUiStore";
import { useMessages } from "@/hooks/useMessages";
import { useListScope } from "@/hooks/useFolderSources";
import { useSearch } from "@/hooks/useSearch";
import { useTagMessages } from "@/hooks/useTags";
import { isValidCommittedSearch, normalizeSearchQuery } from "@/lib/search-parser";
import { listNeighbour } from "@/lib/swipe";

export interface ReaderTarget {
  folder: string;
  uid: number;
}

/**
 * The messages before and after the open one, in the order of the list it was
 * opened from (search results, a tag, or the folder; with or without
 * conversations, whatever the list shows), like k / j. `open` shows one the
 * way the list or search results would.
 */
export function useReaderNavigation(): {
  previous: ReaderTarget | null;
  next: ReaderTarget | null;
  open: (target: ReaderTarget) => void;
} {
  const activeFolder = useUiStore((s) => s.activeFolder);
  const scope = useListScope();
  const activeTagId = useUiStore((s) => s.activeTagId);
  const selectedUid = useUiStore((s) => s.selectedMessageUid);
  const searchActive = useUiStore((s) => s.searchActive);
  const searchQuery = useUiStore((s) => s.searchQuery);
  const searchSortOrder = useUiStore((s) => s.searchSortOrder);
  const inSearch = searchActive && isValidCommittedSearch(normalizeSearchQuery(searchQuery));

  const { data: folderData } = useMessages(inSearch || activeTagId ? "" : activeFolder, scope);
  const { data: tagData } = useTagMessages(inSearch ? null : activeTagId);
  const { data: searchData } = useSearch(inSearch ? searchQuery : "", undefined, searchSortOrder);

  const list = useMemo<ReaderTarget[]>(() => {
    if (inSearch) return (searchData?.pages.flatMap((p) => p.results) ?? []).map((r) => ({ folder: r.folder_name, uid: r.uid }));
    if (activeTagId) return (tagData?.messages ?? []).map((m) => ({ folder: m.folder_name, uid: m.uid }));
    return (folderData?.pages.flatMap((p) => p.messages) ?? []).map((m) => ({ folder: m.folder_name, uid: m.uid }));
  }, [inSearch, activeTagId, searchData?.pages, tagData?.messages, folderData?.pages]);

  // In a folder every row is in the active folder; search results and tags mix folders.
  const isCurrent = useCallback(
    (t: ReaderTarget) => t.uid === selectedUid && (activeTagId && !inSearch ? true : t.folder === activeFolder),
    [selectedUid, activeFolder, activeTagId, inSearch],
  );
  const previous = useMemo(() => listNeighbour(list, isCurrent, "previous"), [list, isCurrent]);
  const next = useMemo(() => listNeighbour(list, isCurrent, "next"), [list, isCurrent]);

  const open = useCallback(
    (target: ReaderTarget) => {
      const ui = useUiStore.getState();
      // Search results open in their own folder (like the k / j keys).
      if (inSearch && target.folder !== ui.activeFolder) ui.setActiveFolder(target.folder);
      ui.selectMessage(target.uid);
    },
    [inSearch],
  );

  return { previous, next, open };
}
