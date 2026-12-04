"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Bookmark, BookmarkCheck, Clock, HelpCircle, Search, X } from "lucide-react";
import { Chip } from "@/components/ui/Chip";
import { useUiStore } from "@/stores/useUiStore";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useForgetSearch, useRecentSearches, useRememberSearch } from "@/hooks/useRecentSearches";
import { useDeleteSavedSearch, useSaveSearch, useSavedSearches } from "@/hooks/useSavedSearches";
import {
  getFilterLabel,
  isValidCommittedSearch,
  normalizeSearchQuery,
  parseSearchQuery,
  removeFilterFromQuery,
} from "@/lib/search-parser";

const SEARCH_TIPS = [
  { operator: "from:", example: "from:alice@example.com", desc: "Filter by sender" },
  { operator: "to:", example: "to:bob@example.com", desc: "Filter by recipient" },
  { operator: "cc:", example: "cc:alice@example.com", desc: "Filter by CC recipient" },
  { operator: "subject:", example: 'subject:"meeting notes"', desc: "Search subject only" },
  { operator: "in: / folder:", example: "in:Sent", desc: "Filter by folder" },
  { operator: "date:", example: "date:2022  or  date:2022-06", desc: "Year, month, or exact date" },
  { operator: "after:", example: "after:2024-01-01  or  after:last-week", desc: "After a date or relative period" },
  { operator: "before:", example: "before:2023  or  before:yesterday", desc: "Before a date or relative period" },
  { operator: "has:attachment", example: "has:attachment", desc: "Has attachments" },
  { operator: "has:invite", example: "has:invite", desc: "Meeting invitations" },
  { operator: "is:", example: "is:unread  /  is:flagged  /  is:read", desc: "Filter by read/flag state" },
  { operator: "tag:", example: 'tag:work  or  tag:"to do"', desc: "Messages with a tag" },
  { operator: "-operator:", example: "-from:newsletter@  /  -tag:work  /  -is:read", desc: "Exclude — negate any operator with -" },
];

/**
 * `embedded`: inside the phone header (no own border or padding).
 * `autoFocus`: focus the field when shown (the phone search button opens it).
 */
export function SearchBar({ embedded = false, autoFocus = false }: { embedded?: boolean; autoFocus?: boolean } = {}) {
  const searchQuery = useUiStore((s) => s.searchQuery);
  const searchActive = useUiStore((s) => s.searchActive);
  const setSearchQuery = useUiStore((s) => s.setSearchQuery);
  const setSearchActive = useUiStore((s) => s.setSearchActive);
  const clearSearch = useUiStore((s) => s.clearSearch);
  const searchResultCount = useUiStore((s) => s.searchResultCount);

  const isMobile = useIsMobile();
  const [inputValue, setInputValue] = useState(searchQuery);
  const [showTips, setShowTips] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const tipsButtonRef = useRef<HTMLButtonElement>(null);
  const tipsRef = useRef<HTMLDivElement>(null);
  const tipsId = useId();
  const recentId = useId();
  const [focused, setFocused] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const { data: recentSearches } = useRecentSearches();
  const rememberSearch = useRememberSearch();
  const forgetSearch = useForgetSearch();
  const { data: savedSearches } = useSavedSearches();
  const saveSearch = useSaveSearch();
  const deleteSavedSearch = useDeleteSavedSearch();
  const savedMatch = searchActive ? savedSearches?.find((s) => s.query === searchQuery) : undefined;
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelDebounce = useCallback(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }, []);

  // Parse the current query for filter chips
  const parsed = parseSearchQuery(inputValue);

  // Latest searches under the field: all of them in an empty field, else those
  // containing what is typed.
  const typed = inputValue.trim().toLowerCase();
  const recentShown = (recentSearches ?? [])
    .filter((q) => !typed || (q.toLowerCase().includes(typed) && q.toLowerCase() !== typed))
    .slice(0, 10);
  const showRecent = focused && !showTips && recentShown.length > 0;

  // Debounce input changes before updating the store
  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const value = e.target.value;
      const normalizedValue = normalizeSearchQuery(value);

      setInputValue(value);
      setHighlight(-1);
      cancelDebounce();

      if (normalizedValue === "") {
        clearSearch();
        return;
      }

      debounceRef.current = setTimeout(() => {
        if (!isValidCommittedSearch(normalizedValue)) {
          return;
        }

        setSearchQuery(normalizedValue);
        setSearchActive(true);
      }, 400);
    },
    [cancelDebounce, clearSearch, setSearchActive, setSearchQuery],
  );

  // Run a search from the recent list.
  const applyRecent = useCallback(
    (query: string) => {
      cancelDebounce();
      setInputValue(query);
      setHighlight(-1);
      if (isValidCommittedSearch(query)) {
        setSearchQuery(query);
        setSearchActive(true);
        rememberSearch(query);
      }
      inputRef.current?.blur();
    },
    [cancelDebounce, rememberSearch, setSearchActive, setSearchQuery],
  );

  // Handle Enter to commit and blur, Escape to clear; arrows walk the recent list
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (showRecent && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const n = recentShown.length;
        setHighlight((h) => (e.key === "ArrowDown" ? (h + 1) % n : h <= 0 ? n - 1 : h - 1));
        return;
      }
      if (e.key === "Enter" && showRecent && highlight >= 0 && recentShown[highlight]) {
        e.preventDefault();
        applyRecent(recentShown[highlight]);
        return;
      }
      if (e.key === "Delete" && showRecent && highlight >= 0 && recentShown[highlight]) {
        e.preventDefault();
        forgetSearch(recentShown[highlight]);
        setHighlight((h) => Math.min(h, recentShown.length - 2));
        return;
      }
      if (e.key === "Enter") {
        const normalizedValue = normalizeSearchQuery(inputValue);
        if (isValidCommittedSearch(normalizedValue)) {
          setSearchQuery(normalizedValue);
          setSearchActive(true);
          rememberSearch(normalizedValue);
        }
        inputRef.current?.blur();
      } else if (e.key === "Escape" && showRecent && highlight >= 0) {
        setHighlight(-1);
      } else if (e.key === "Escape") {
        setInputValue("");
        cancelDebounce();
        clearSearch();
        setShowTips(false);
        inputRef.current?.blur();
      }
    },
    [applyRecent, cancelDebounce, clearSearch, forgetSearch, highlight, inputValue, recentShown, rememberSearch, setSearchActive, setSearchQuery, showRecent],
  );

  // Clear button handler
  const handleClear = useCallback(() => {
    setInputValue("");
    cancelDebounce();
    clearSearch();
    inputRef.current?.focus();
  }, [cancelDebounce, clearSearch]);

  // Cancel debounce on blur to avoid unexpected state updates
  const handleBlur = useCallback(() => {
    cancelDebounce();
    setFocused(false);
    setHighlight(-1);
  }, [cancelDebounce]);

  // Remove a filter chip
  const handleRemoveFilter = useCallback(
    (filterRaw: string) => {
      const newQuery = removeFilterFromQuery(inputValue, filterRaw);
      const normalizedQuery = normalizeSearchQuery(newQuery);

      setInputValue(newQuery);
      cancelDebounce();

      if (normalizedQuery === "") {
        clearSearch();
        return;
      }

      if (isValidCommittedSearch(normalizedQuery)) {
        setSearchQuery(normalizedQuery);
        setSearchActive(true);
      }
    },
    [cancelDebounce, clearSearch, inputValue, setSearchActive, setSearchQuery],
  );

  // Insert a tip operator into the input
  const handleTipClick = useCallback(
    (operator: string) => {
      const newValue = inputValue ? `${inputValue} ${operator}` : operator;
      setInputValue(newValue);
      setShowTips(false);
      inputRef.current?.focus();
    },
    [inputValue],
  );

  // Global Cmd/Ctrl+K shortcut to focus search
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);

  // On mobile, focus search input 230ms after becoming active (after panel slide completes)
  useEffect(() => {
    if (!searchActive) return;
    const t = setTimeout(() => inputRef.current?.focus(), 230);
    return () => clearTimeout(t);
  }, [searchActive]);

  // Dismiss tips popover on outside click or Escape
  useEffect(() => {
    if (!showTips) return;

    const handleOutsideClick = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        tipsRef.current &&
        !tipsRef.current.contains(target) &&
        tipsButtonRef.current &&
        !tipsButtonRef.current.contains(target)
      ) {
        setShowTips(false);
      }
    };

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowTips(false);
        tipsButtonRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("touchstart", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("touchstart", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [showTips]);

  // Cleanup pending debounce on unmount
  useEffect(() => {
    return () => cancelDebounce();
  }, [cancelDebounce]);

  // Sync input value when the Zustand store is cleared externally (e.g. pressing
  // Escape or clicking the clear button).  This is an intentional synchronisation
  // between external state and local component state.
  useEffect(() => {
    if (!searchActive && searchQuery === "") {
      setInputValue(""); // eslint-disable-line react-hooks/set-state-in-effect -- syncing external store -> local state
    }
  }, [searchActive, searchQuery]);

  // A saved search run from the folder list sets the query from outside.
  useEffect(() => {
    if (searchActive && searchQuery && normalizeSearchQuery(inputValue) !== searchQuery) {
      setInputValue(searchQuery); // eslint-disable-line react-hooks/set-state-in-effect -- syncing external store -> local state
    }
    // Only when the store changes; typing must not be overwritten.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, searchActive]);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  return (
    <div className={embedded ? "flex min-w-0 flex-1 flex-col" : "flex shrink-0 flex-col border-b border-border"}>
      <div className={embedded ? "flex items-center gap-2" : "flex items-center gap-2 px-3 py-1.5"}>
        <div className="relative flex flex-1 items-center">
          <Search className="pointer-events-none absolute left-2 size-4 text-muted-foreground" />
          <input
            ref={inputRef}
            type="text"
            name="mail-search"
            value={inputValue}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            onFocus={() => setFocused(true)}
            role="combobox"
            aria-expanded={showRecent}
            aria-controls={recentId}
            aria-autocomplete="list"
            aria-activedescendant={showRecent && highlight >= 0 ? `${recentId}-${highlight}` : undefined}
            autoComplete="off"
            placeholder={isMobile ? "Search mail..." : "Search mail... (Ctrl+K)"}
            data-search-input
            className="h-8 w-full rounded-md border border-border bg-background py-1 pl-8 pr-20 text-sm placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />
          <div className="absolute right-2 flex items-center gap-1">
            {searchActive && searchQuery && (
              <button
                type="button"
                onClick={() =>
                  savedMatch ? deleteSavedSearch.mutate(savedMatch.id) : saveSearch.mutate({ query: searchQuery })
                }
                aria-label={savedMatch ? "Remove from saved searches" : "Save search"}
                title={savedMatch ? `Saved as "${savedMatch.name}" (click to remove)` : "Save search (shown in the folder list)"}
                className="touch-expand flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
              >
                {savedMatch ? <BookmarkCheck className="size-3.5 text-primary" /> : <Bookmark className="size-3.5" />}
              </button>
            )}
            {inputValue && (
              <button
                type="button"
                onClick={handleClear}
                aria-label="Clear search"
                className="touch-expand flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
            <button
              ref={tipsButtonRef}
              type="button"
              onClick={() => setShowTips((prev) => !prev)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setShowTips((prev) => !prev);
                } else if (e.key === "Escape" && showTips) {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowTips(false);
                }
              }}
              aria-expanded={showTips}
              aria-controls={tipsId}
              aria-label="Search tips"
              className="touch-expand flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
            >
              <HelpCircle className="size-3.5" />
            </button>
          </div>

          {/* Latest searches (kept on the server). mousedown + preventDefault keeps the focus in the field. */}
          {showRecent && (
            <div
              id={recentId}
              role="listbox"
              aria-label="Recent searches"
              className="absolute left-0 top-full z-50 mt-1 w-full overflow-hidden rounded-md border border-border bg-popover py-1 shadow-md"
            >
              {recentShown.map((q, i) => (
                <div
                  key={q}
                  id={`${recentId}-${i}`}
                  role="option"
                  aria-selected={i === highlight}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyRecent(q);
                  }}
                  onMouseEnter={() => setHighlight(i)}
                  className={`group flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-sm ${i === highlight ? "bg-accent" : ""}`}
                >
                  <Clock className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{q}</span>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`Remove "${q}" from recent searches`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      forgetSearch(q);
                    }}
                    className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-60 hover:bg-muted-foreground/20 hover:text-foreground group-hover:opacity-100"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ))}
              {!typed && (
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    forgetSearch();
                  }}
                  className="mt-1 w-full border-t border-border px-2.5 pt-1.5 pb-0.5 text-left text-xs text-muted-foreground hover:text-foreground"
                >
                  Clear recent searches
                </button>
              )}
            </div>
          )}

          {/* Search tips popover */}
          {showTips && (
            <div
              ref={tipsRef}
              id={tipsId}
              role="dialog"
              aria-label="Search operators"
              className="absolute left-0 top-full z-50 mt-1 w-full rounded-md border border-border bg-popover p-2 shadow-md"
            >
              <p className="mb-1.5 text-xs font-medium text-foreground">
                Search operators
              </p>
              <div className="space-y-1">
                {SEARCH_TIPS.map((tip) => (
                  <button
                    key={tip.operator}
                    type="button"
                    onClick={() => handleTipClick(tip.operator)}
                    className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-xs transition-colors hover:bg-accent active:bg-accent/70"
                  >
                    <code className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-primary">
                      {tip.operator}
                    </code>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {tip.desc}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        {searchActive && searchResultCount != null && (
          <span className="shrink-0 text-xs text-muted-foreground">
            {searchResultCount} result{searchResultCount !== 1 ? "s" : ""}
          </span>
        )}
      </div>

      {/* Filter chips */}
      {parsed.filters.length > 0 && inputValue && (
        <div className="flex flex-wrap gap-1 px-3 pb-1.5">
          {parsed.filters.map((filter, idx) => (
            <Chip
              key={`${filter.operator}-${idx}`}
              variant={filter.negated ? "destructive" : "default"}
              onRemove={() => handleRemoveFilter(filter.raw)}
              removeLabel={`Remove ${filter.operator} filter`}
            >
              {getFilterLabel(filter)}
            </Chip>
          ))}
        </div>
      )}
    </div>
  );
}
