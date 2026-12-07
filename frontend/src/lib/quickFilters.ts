/** Quick filters above the message list, in the order they show (and are kept in). */
export const QUICK_FILTERS = ["unread", "flagged", "attachments"] as const;
export type QuickFilter = (typeof QUICK_FILTERS)[number];

/** Parse the URL's `filter=unread,flagged` (unknown names are left out). */
export function parseQuickFilters(value: string | null): QuickFilter[] {
  const names = (value ?? "").split(",");
  return QUICK_FILTERS.filter((f) => names.includes(f));
}
