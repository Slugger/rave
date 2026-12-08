"use client";

import { cn } from "@/lib/utils";
import { useTranslations } from "@/lib/i18n";

/**
 * The header's select-all box of the message list and the search results:
 * checked when every loaded row is selected, a dash when some are.
 */
export function SelectAllCheckbox({
  allSelected,
  someSelected,
  empty,
  disabled,
  onToggle,
}: {
  allSelected: boolean;
  someSelected: boolean;
  empty: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations("mailList");
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={allSelected ? true : someSelected ? "mixed" : false}
      aria-label={allSelected ? t("deselectAll") : t("selectAll")}
      disabled={empty || disabled}
      onClick={onToggle}
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded border transition-colors transition-opacity",
        empty ? 'opacity-50'
          : allSelected || someSelected
            ? "border-primary bg-primary text-primary-foreground"
            : "border-muted-foreground/40 bg-transparent hover:border-primary",
      )}
    >
      {allSelected && (
        <svg
          className="size-3"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2.5 6l2.5 2.5 4.5-5" />
        </svg>
      )}
      {someSelected && (
        <svg className="size-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M3 6h6" />
        </svg>
      )}
    </button>
  );
}
