"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Menu, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getMotionTokens } from "@/lib/motion/config";
import type { SettingsTabId } from "@/lib/settingsRegistry";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/useUiStore";

/** Opens Settings, at `tab` when given (else where it opens anyway). */
export function openSettings(tab?: SettingsTabId) {
  const ui = useUiStore.getState();
  ui.setViewMode("settings");
  if (tab) ui.setSettingsTab(tab);
}

/** An entry in a tab's drawer: icon, label and an optional count. */
export function DrawerItem({
  icon,
  label,
  count,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  count?: number;
  onClick: () => void;
}) {
  return (
    <Button variant="ghost" size="sm" className="h-10 w-full justify-start gap-2" onClick={onClick}>
      {icon}
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      {count ? <span className="text-xs text-muted-foreground">{count}</span> : null}
    </Button>
  );
}

/**
 * The ☰ at the top left of a tab where the nav rail is hidden (phones and the
 * compact desktop layout, below `lg:`), like Mail's folder drawer button. It
 * opens a drawer from the left with the tab's own entries (`children`, given
 * a `close`) and Settings at the bottom (at `settingsTab` when given). The
 * drawer closes on a tap outside it, Escape, or a choice.
 */
export function TabDrawer({
  title,
  settingsTab,
  className,
  children,
}: {
  title: string;
  settingsTab?: SettingsTabId;
  className?: string;
  children?: (close: () => void) => ReactNode;
}) {
  const t = useTranslations("shell");
  const tn = useTranslations("nav");
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const mode = useUiStore((s) => s.effectiveAnimationMode);
  const ms = useMemo(() => getMotionTokens(mode).duration.normal * 1000, [mode]);
  const close = () => setOpen(false);

  // Escape closes it (before the app's own Escape shortcut); focus moves in.
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);

  const drawer = (
    <div className="lg:hidden">
      <div
        aria-hidden
        data-testid="tab-drawer-backdrop"
        onClick={close}
        className="fixed inset-0 z-40 bg-black/50 transition-opacity"
        style={{ opacity: open ? 1 : 0, pointerEvents: open ? "auto" : "none", transitionDuration: `${ms}ms` }}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="tab-drawer"
        {...(!open ? { inert: true } : {})}
        className="fixed bottom-0 left-0 z-50 flex flex-col bg-sidebar shadow-xl"
        style={{
          top: "var(--demo-banner-h, 0px)",
          width: "min(72vw, 260px)",
          paddingTop: "env(safe-area-inset-top)",
          paddingBottom: "env(safe-area-inset-bottom)",
          paddingLeft: "env(safe-area-inset-left)",
          transform: `translateX(${open ? 0 : -100}%)`,
          // Hidden once slid out, so nothing in it is reached with Tab.
          visibility: open ? "visible" : "hidden",
          transition: `transform ${ms}ms cubic-bezier(0.2, 0, 0, 1), visibility ${ms}ms`,
        }}
      >
        {/* No heading: the tab's own header already names it (aria-label does here). */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-3">{children?.(close)}</div>
        <div className="border-t border-sidebar-border p-2">
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start gap-2 text-muted-foreground hover:text-foreground"
            onClick={() => {
              close();
              openSettings(settingsTab);
            }}
          >
            <Settings className="size-4" />
            {tn("settings")}
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <button
        type="button"
        aria-label={t("openMenu")}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cn(
          "flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground active:bg-accent/70 lg:hidden",
          className,
        )}
      >
        <Menu className="size-6" />
      </button>
      {/* The tab panels render in the browser only (LazyPanels). */}
      {typeof document !== "undefined" && createPortal(drawer, document.body)}
    </>
  );
}
