/**
 * Query keys of a folder's message lists. A folder has its whole list
 * (["messages", folder]) and, for the archive shown by year, one list per year
 * (["messages", folder, "year", 2025]) and the year counts
 * (["messages", folder, "years"]). Everything under ["messages", folder]
 * refetches when the folder changes (a move, a delete, a WebSocket event), so
 * the year counts follow mail moved into or out of the archive.
 */

import type { InfiniteData, QueryClient, QueryKey } from "@tanstack/react-query";

import { useUiStore } from "@/stores/useUiStore";
import type { MessagesResponse } from "@/types/message";

export type MessageListData = InfiniteData<MessagesResponse>;

/** The list of `folder`, or of one year of it. */
export function messageListKey(folder: string, year: number | null = null): QueryKey {
  return year === null ? ["messages", folder] : ["messages", folder, "year", year];
}

/** The year counts of `folder` (archive by year). */
export function folderYearsKey(folder: string): QueryKey {
  return ["messages", folder, "years"];
}

/** The list of `folder` on screen: the year shown when that is the open folder. */
export function shownListKey(folder: string): QueryKey {
  const { activeFolder, activeYear } = useUiStore.getState();
  return messageListKey(folder, activeFolder === folder ? activeYear : null);
}

/** The message lists of `folder` (whole and per year), not its year counts. */
export function messageListsFilter(folder: string) {
  return {
    queryKey: ["messages", folder],
    predicate: (q: { queryKey: QueryKey }) => q.queryKey[2] === undefined || q.queryKey[2] === "year",
  };
}

/** Change every loaded list of `folder` (whole and per year) the same way. */
export function patchMessageLists(
  queryClient: QueryClient,
  folder: string,
  patch: (old: MessageListData) => MessageListData,
): void {
  queryClient.setQueriesData<MessageListData>(messageListsFilter(folder), (old) => (old?.pages ? patch(old) : old));
}

/** The loaded lists of `folder`, to put back with `restoreMessageLists`. */
export function snapshotMessageLists(queryClient: QueryClient, folder: string): [QueryKey, MessageListData | undefined][] {
  return queryClient.getQueriesData<MessageListData>(messageListsFilter(folder));
}

export function restoreMessageLists(queryClient: QueryClient, snapshot: [QueryKey, MessageListData | undefined][] | undefined): void {
  for (const [key, data] of snapshot ?? []) queryClient.setQueryData(key, data);
}

/**
 * Minutes east of UTC at New Year in the browser's time zone. Years are
 * counted and listed with this one offset, so a year's count and its list
 * always agree (New Year falls in winter time in the northern hemisphere, in
 * summer time in the southern one; this offset is the one in force then).
 */
export function newYearTzOffset(now: Date = new Date()): number {
  const offset = -new Date(now.getFullYear(), 0, 1).getTimezoneOffset();
  return offset === 0 ? 0 : offset; // not -0 in the URL
}

/** A folder's title with the year shown, if one is (archive by year): "Archive · 2025". */
export function withYear(title: string, year: number | null): string {
  return year === null ? title : `${title} · ${year}`;
}
