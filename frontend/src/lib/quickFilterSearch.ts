/**
 * The quick filter chips in search mode: each stands for a search operator
 * (QUICK_FILTER_OPERATORS), so a chip is on while its operator is in the
 * query, and toggling it adds or takes out the operator.
 */
import { QUICK_FILTERS, QUICK_FILTER_OPERATORS, type QuickFilter } from "@/lib/quickFilters";
import { normalizeSearchQuery, parseSearchQuery, type ParsedFilter } from "@/lib/search-parser";

function isOperatorOf(filter: QuickFilter, p: ParsedFilter): boolean {
  if (p.negated) return false;
  const value = p.value.toLowerCase();
  switch (filter) {
    case "unread":
      return p.operator === "is" && value === "unread";
    case "flagged":
      return p.operator === "is" && (value === "starred" || value === "flagged");
    case "attachments":
      return p.operator === "has" && value === "attachment";
  }
}

/** The quick filters a search query asks for (their operators, not negated). */
export function quickFiltersInQuery(query: string): QuickFilter[] {
  const { filters } = parseSearchQuery(query);
  return QUICK_FILTERS.filter((f) => filters.some((p) => isOperatorOf(f, p)));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Takes a quick filter's operators out of a query (whole tokens only). */
export function removeQuickFilterFromQuery(query: string, filter: QuickFilter): string {
  const raws = parseSearchQuery(query).filters.filter((p) => isOperatorOf(filter, p)).map((p) => p.raw);
  const out = raws.reduce((q, raw) => q.replace(new RegExp(`(^|\\s)${escapeRegExp(raw)}(?=\\s|$)`), "$1"), query);
  return normalizeSearchQuery(out);
}

/** Adds the chip's operator to a search query, or takes it out when it is there. */
export function toggleQuickFilterInQuery(query: string, filter: QuickFilter): string {
  return quickFiltersInQuery(query).includes(filter)
    ? removeQuickFilterFromQuery(query, filter)
    : normalizeSearchQuery(`${query} ${QUICK_FILTER_OPERATORS[filter]}`);
}
