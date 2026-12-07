"use client";

import { Mail, Paperclip, Star, X } from "lucide-react";

import { useUiStore } from "@/stores/useUiStore";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { QUICK_FILTERS, type QuickFilter } from "@/lib/quickFilters";

const ICONS: Record<QuickFilter, typeof Mail> = { unread: Mail, flagged: Star, attachments: Paperclip };
const LABELS = { unread: "filterUnread", flagged: "filterStarred", attachments: "filterAttachments" } as const;

/**
 * Quick filters above the message list: Unread, Starred, Attachments. Each
 * is a toggle; they combine, and apply to the folder, year or account shown
 * (filtered by the server, so paging and counts follow). One compact row;
 * on a narrow screen it scrolls sideways instead of wrapping.
 */
export function QuickFilterChips() {
  const t = useTranslations("mailList");
  const filters = useUiStore((s) => s.listFilters);
  const toggle = useUiStore((s) => s.toggleListFilter);
  const setFilters = useUiStore((s) => s.setListFilters);

  return (
    <div
      role="toolbar"
      aria-label={t("quickFilters")}
      className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border px-3 py-1.5 [scrollbar-width:none] md:px-4"
    >
      {QUICK_FILTERS.map((f) => {
        const Icon = ICONS[f];
        const on = filters.includes(f);
        return (
          <button
            key={f}
            type="button"
            aria-pressed={on}
            data-filter={f}
            onClick={() => toggle(f)}
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors",
              on
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <Icon className={cn("size-3", on && f === "flagged" && "fill-current")} aria-hidden />
            {t(LABELS[f])}
          </button>
        );
      })}
      {filters.length > 0 && (
        <button
          type="button"
          onClick={() => setFilters([])}
          aria-label={t("clearFilters")}
          title={t("clearFilters")}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      )}
    </div>
  );
}
