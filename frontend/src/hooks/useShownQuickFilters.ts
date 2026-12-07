"use client";

import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { parseQuickFilterSetting, type QuickFilter } from "@/lib/quickFilters";

/**
 * The quick filter chips the user wants shown (Settings → Reading). Until
 * the preferences are in, the default: all of them.
 */
export function useShownQuickFilters(): QuickFilter[] {
  const { data } = useDisplayPreferences();
  return parseQuickFilterSetting(data?.quick_filters);
}
