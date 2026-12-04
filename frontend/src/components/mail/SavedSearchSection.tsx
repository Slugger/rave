"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { ChevronRight, Pencil, Plus, Search, X } from "lucide-react";
import { AnimatedDiv } from "@/lib/motion/AnimatedDiv";
import { createFadeSlideVariants } from "@/lib/motion/variants";
import { useUiStore } from "@/stores/useUiStore";
import { cn } from "@/lib/utils";
import {
  useDeleteSavedSearch,
  useRunSavedSearch,
  useSaveSearch,
  useSavedSearches,
  useUpdateSavedSearch,
} from "@/hooks/useSavedSearches";
import { useTranslations } from "@/lib/i18n";

/**
 * Saved searches in the folder list: a click runs the search, double-click
 * renames, × removes. + saves the current search (or a typed one).
 */
export function SavedSearchSection() {
  const t = useTranslations("folderTree.savedSearches");
  const tc = useTranslations("common");
  const { data } = useSavedSearches();
  const save = useSaveSearch();
  const update = useUpdateSavedSearch();
  const remove = useDeleteSavedSearch();
  const run = useRunSavedSearch();
  const searchQuery = useUiStore((s) => s.searchQuery);
  const searchActive = useUiStore((s) => s.searchActive);
  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const sectionMotion = useMemo(() => createFadeSlideVariants(effectiveAnimationMode, "y"), [effectiveAnimationMode]);

  const [collapsed, setCollapsed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  // A saved search being edited (name and search), or null.
  const [editing, setEditing] = useState<number | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (creating || editing !== null) nameRef.current?.focus();
  }, [creating, editing]);

  const searches = data ?? [];

  const startCreate = () => {
    setEditing(null);
    setQuery(searchActive ? searchQuery : "");
    setName("");
    setCreating(true);
    setCollapsed(false);
  };
  const startEdit = (s: { id: number; name: string; query: string }) => {
    setCreating(false);
    setEditing(s.id);
    setName(s.name);
    setQuery(s.query);
  };
  const close = () => {
    setCreating(false);
    setEditing(null);
  };
  const submit = () => {
    if (!query.trim()) return;
    if (editing !== null) {
      const id = editing;
      const wasRunning = searchActive && searches.find((s) => s.id === id)?.query === searchQuery;
      update.mutate(
        { id, name: name.trim() || query.trim(), query },
        {
          onSuccess: () => {
            close();
            // The changed search is shown at once if it was the one open.
            if (wasRunning) run(query.trim());
          },
        },
      );
    } else {
      save.mutate({ query, name: name.trim() || undefined }, { onSuccess: close });
    }
  };

  const inputClass =
    "min-w-0 w-full rounded border border-input bg-background px-2 py-1 text-sm outline-none focus:border-ring focus:ring-1 focus:ring-ring/50";

  const form = (
                <div className="flex flex-col gap-1.5 px-3 py-1.5">
                  <input
                    ref={nameRef}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") submit();
                      if (e.key === "Escape") close();
                    }}
                    placeholder={tc("name")}
                    aria-label={tc("name")}
                    className={inputClass}
                  />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") submit();
                      if (e.key === "Escape") close();
                    }}
                    placeholder={t("queryPlaceholder")}
                    aria-label={tc("search")}
                    className={cn(inputClass, "font-mono text-xs")}
                  />
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={submit}
                      disabled={!query.trim() || save.isPending}
                      className="flex-1 rounded-md bg-primary px-2 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                    >
                      {editing !== null ? t("saveChanges") : tc("save")}
                    </button>
                    <button
                      type="button"
                      onClick={() => close()}
                      className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
                    >
                      {tc("cancel")}
                    </button>
                  </div>
                  {save.isError && <p className="text-xs text-destructive">{(save.error as Error).message}</p>}
                </div>
  );


  return (
    <div className="mt-2 border-t border-sidebar-border pt-2">
      <div className="flex items-center gap-1 px-3 py-1">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="flex min-w-0 flex-1 items-center gap-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
        >
          <ChevronRight className={cn("size-3 transition-transform", !collapsed && "rotate-90")} />
          <span className="flex-1 text-left">{t("title")}</span>
        </button>
        <button type="button" onClick={startCreate} className="rounded p-0.5 hover:bg-sidebar-accent" title={t("saveSearch")}>
          <Plus className="size-3" />
        </button>
      </div>

      <AnimatePresence initial={false}>
        {!collapsed && (
          <AnimatedDiv
            key="saved-search-body"
            variants={sectionMotion}
            initial={sectionMotion.initial}
            animate={sectionMotion.animate}
            exit={sectionMotion.exit}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-0.5 pt-0.5">
              {searches.map((s) =>
                editing === s.id ? (
                  <div key={s.id}>{form}</div>
                ) : (
                  <div
                    key={s.id}
                    role="button"
                    tabIndex={0}
                    title={s.query}
                    onClick={() => run(s.query)}
                    onDoubleClick={() => startEdit(s)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") run(s.query);
                      if (e.key === "F2") startEdit(s);
                    }}
                    className={cn(
                      "group flex w-full cursor-pointer items-center gap-2.5 rounded-md px-3 py-1.5 text-sm transition-colors",
                      searchActive && searchQuery === s.query
                        ? "bg-primary/10 font-semibold text-primary"
                        : "font-medium text-sidebar-foreground hover:bg-sidebar-accent",
                    )}
                  >
                    <Search className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="flex-1 truncate text-left">{s.name}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        startEdit(s);
                      }}
                      className="rounded p-0.5 text-muted-foreground opacity-0 hover:text-foreground focus:opacity-100 group-hover:opacity-100 max-md:opacity-60"
                      title={t("edit")}
                      aria-label={t("editNamed", { name: s.name })}
                    >
                      <Pencil className="size-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        remove.mutate(s.id);
                      }}
                      className="rounded p-0.5 text-muted-foreground opacity-0 hover:text-destructive focus:opacity-100 group-hover:opacity-100 max-md:opacity-60"
                      title={t("remove")}
                      aria-label={t("removeNamed", { name: s.name })}
                    >
                      <X className="size-3" />
                    </button>
                  </div>
                ),
              )}

              {creating && form}
            </div>
          </AnimatedDiv>
        )}
      </AnimatePresence>
    </div>
  );
}
