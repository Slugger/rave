import type { QueryClient } from "@tanstack/react-query";

/**
 * Reload the search results (Rav's own and the IMAP server's hits) after
 * messages were moved, deleted, flagged, tagged or snoozed, so a hit that left
 * its folder disappears and the rest show their new state. Only the results
 * on screen are fetched again; the rest are marked stale.
 */
export function refreshSearchResults(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ["search"] });
  void queryClient.invalidateQueries({ queryKey: ["search-server"] });
}
