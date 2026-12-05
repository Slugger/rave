"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { apiGet } from "@/lib/api";
import { resolveFolderId } from "@/lib/folders";
import { folderYearsKey, newYearTzOffset } from "@/lib/messageLists";
import { useFolders } from "@/hooks/useFolders";
import type { FolderYearsResponse } from "@/types/generated/FolderYearsResponse";

/** How often the counts are asked for again while the folder is still syncing. */
const SYNCING_REFETCH_MS = 15_000;

/**
 * The years a folder's messages are dated in (archive by year), counted in
 * the browser's time zone from Rave's cache. While the cache does not hold the
 * whole folder yet (`complete: false`) the server fills it in the background
 * and the counts are fetched again until they are complete. They live under
 * the folder's ["messages", folder] key, so a move, a delete or a WebSocket
 * event for the folder refreshes them too.
 */
export function useFolderYears(folder: string | null, enabled: boolean) {
  const queryClient = useQueryClient();
  const foldersLoaded = !!useFolders().data;
  return useQuery({
    queryKey: folderYearsKey(folder ?? ""),
    queryFn: () =>
      apiGet<FolderYearsResponse>(
        `/folders/${encodeURIComponent(resolveFolderId(queryClient, folder ?? ""))}/years?tz_offset=${newYearTzOffset()}`,
      ),
    enabled: enabled && !!folder && foldersLoaded,
    refetchInterval: (query) => (query.state.data && !query.state.data.complete ? SYNCING_REFETCH_MS : false),
  });
}
