/** Quick filters above the message list, in the order they show (and are kept in). */
export const QUICK_FILTERS = ["unread", "flagged", "attachments"] as const;
export type QuickFilter = (typeof QUICK_FILTERS)[number];

/** Parse the URL's `filter=unread,flagged` (unknown names are left out). */
export function parseQuickFilters(value: string | null): QuickFilter[] {
  const names = (value ?? "").split(",");
  return QUICK_FILTERS.filter((f) => names.includes(f));
}

/**
 * The chips shown (Settings → Reading, `quick_filters` in the display
 * preferences): never set (null) = all of them, "" = none, otherwise a
 * comma list.
 */
export function parseQuickFilterSetting(value: string | null | undefined): QuickFilter[] {
  return value == null ? [...QUICK_FILTERS] : parseQuickFilters(value);
}

/** The setting for a choice of chips: all of them is the default (null). */
export function quickFilterSetting(chips: readonly QuickFilter[]): string | null {
  const chosen = QUICK_FILTERS.filter((f) => chips.includes(f));
  return chosen.length === QUICK_FILTERS.length ? null : chosen.join(",");
}

/** The search operator each chip stands for (backend routes/search.rs). */
export const QUICK_FILTER_OPERATORS: Record<QuickFilter, string> = {
  unread: "is:unread",
  flagged: "is:starred",
  attachments: "has:attachment",
};
