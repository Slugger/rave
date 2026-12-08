"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlarmClock, AlarmClockOff, Download, ListTodo, MoreHorizontal, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ActionTooltip } from "./ActionTooltip";
import { SnoozePicker } from "./SnoozeMenu";
import { useMenuKeyboard } from "@/hooks/useMenuKeyboard";
import { useTranslations } from "@/lib/i18n";
import { shortcutHint, useShortcutBindings } from "@/lib/shortcuts/useShortcutBindings";

const ITEM_CLASS =
  "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none active:bg-accent/70 disabled:pointer-events-none disabled:opacity-40";

/**
 * The reading pane's "⋯" menu: Snooze (and Unsnooze in the Snoozed folder),
 * Print, Download (.eml) and Make task. The snooze picker opens under the same button, also
 * from the snooze shortcut (the store's `snoozeMenuOpen`).
 */
export function MessageMoreMenu({
  disabled,
  showLabel,
  snoozeOpen,
  onSnoozeOpenChange,
  snoozeDisabled,
  onSnooze,
  onUnsnooze,
  onPrint,
  onDownloadEml,
  onMakeTask,
}: {
  disabled: boolean;
  showLabel: boolean;
  snoozeOpen: boolean;
  onSnoozeOpenChange: (open: boolean) => void;
  snoozeDisabled: boolean;
  onSnooze: (at: Date) => void;
  /** Given in the Snoozed folder: the message goes back now. */
  onUnsnooze?: () => void;
  onPrint: () => void;
  /** Save the message's source as a .eml file. */
  onDownloadEml: () => void;
  onMakeTask: () => void;
}) {
  const tc = useTranslations("common");
  const t = useTranslations("reader.actions");
  const ts = useTranslations("snooze");
  const bindings = useShortcutBindings();
  const snoozeKey = shortcutHint(bindings, "snooze");
  const makeTaskKey = shortcutHint(bindings, "makeTask");
  const [menuOpen, setMenuOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => setMenuOpen(false), []);
  // Escape gives the focus back to the button, as a menu should.
  const closeAndFocus = useCallback(() => {
    setMenuOpen(false);
    buttonRef.current?.focus();
  }, []);
  useMenuKeyboard(menuRef, menuOpen, closeAndFocus);

  const pickerOpen = snoozeOpen && !snoozeDisabled && !disabled;
  useEffect(() => {
    if (!menuOpen && !pickerOpen) return;
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        close();
        onSnoozeOpenChange(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && pickerOpen) {
        e.stopPropagation();
        onSnoozeOpenChange(false);
      }
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [menuOpen, pickerOpen, close, onSnoozeOpenChange]);

  const run = (action: () => void) => {
    setMenuOpen(false);
    action();
  };

  const label = tc("moreActions");
  return (
    <div ref={ref} className="relative">
      <ActionTooltip label={label}>
        <Button
          ref={buttonRef}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          variant="ghost"
          size="sm"
          className="shrink-0 gap-1.5"
          disabled={disabled}
          onClick={() => {
            onSnoozeOpenChange(false);
            setMenuOpen((o) => !o);
          }}
          onKeyDown={(e) => {
            // ArrowDown on the button opens the menu (its first item takes the focus).
            if (e.key === "ArrowDown" && !menuOpen) {
              e.preventDefault();
              onSnoozeOpenChange(false);
              setMenuOpen(true);
            }
          }}
        >
          <MoreHorizontal className="size-4" />
          {showLabel && <span>{tc("more")}</span>}
        </Button>
      </ActionTooltip>

      {menuOpen && !pickerOpen && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          className="absolute right-0 top-full z-50 mt-1 min-w-[200px] rounded-md border border-border bg-popover py-1 shadow-md"
        >
          <button
            type="button"
            role="menuitem"
            data-menu-item
            disabled={snoozeDisabled}
            onClick={() => run(() => onSnoozeOpenChange(true))}
            className={ITEM_CLASS}
          >
            <AlarmClock className="size-3.5" />
            <span className="flex-1">{ts("snooze")}</span>
            {snoozeKey && <kbd className="text-xs text-muted-foreground">{snoozeKey}</kbd>}
          </button>
          {onUnsnooze && (
            <button type="button" role="menuitem" data-menu-item title={t("unsnoozeHint")} onClick={() => run(onUnsnooze)} className={ITEM_CLASS}>
              <AlarmClockOff className="size-3.5" />
              <span className="flex-1">{t("unsnooze")}</span>
            </button>
          )}
          <button type="button" role="menuitem" data-menu-item onClick={() => run(onPrint)} className={ITEM_CLASS}>
            <Printer className="size-3.5" />
            <span className="flex-1">{t("print")}</span>
          </button>
          <button type="button" role="menuitem" data-menu-item onClick={() => run(onDownloadEml)} className={ITEM_CLASS}>
            <Download className="size-3.5" />
            <span className="flex-1">{t("downloadEml")}</span>
          </button>
          <button type="button" role="menuitem" data-menu-item title={t("makeTaskHint")} onClick={() => run(onMakeTask)} className={ITEM_CLASS}>
            <ListTodo className="size-3.5" />
            <span className="flex-1">{t("makeTask")}</span>
            {makeTaskKey && <kbd className="text-xs text-muted-foreground">{makeTaskKey}</kbd>}
          </button>
        </div>
      )}

      {pickerOpen && (
        <div className="absolute right-0 top-full z-50 mt-1 min-w-[220px] rounded-md border border-border bg-popover shadow-md">
          <SnoozePicker
            onPick={(at) => {
              onSnoozeOpenChange(false);
              onSnooze(at);
            }}
          />
        </div>
      )}
    </div>
  );
}
