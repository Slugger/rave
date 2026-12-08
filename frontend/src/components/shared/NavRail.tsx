"use client";

import { useCallback, type MouseEvent } from "react";
import {
  Mail,
  PenSquare,
  Users,
  Calendar,
  ListTodo,
  Settings,
  Moon,
  Sun,
} from "lucide-react";
import { Tooltip } from "radix-ui";
import { runThemeSpreadTransition } from "@/lib/motion/theme-spread";
import { cn } from "@/lib/utils";
import { useComposeStore } from "@/stores/useComposeStore";
import { useUiStore } from "@/stores/useUiStore";
import { useUpdateDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { ConnectionStatus } from "@/components/shared/ConnectionStatus";
import { useWsStatus } from "@/lib/ws-context";
import { useTranslations } from "@/lib/i18n";

type NavButtonClickEvent = MouseEvent<Element>;

function NavButton({
  icon,
  label,
  active,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick?: (event: NavButtonClickEvent) => void;
}) {
  const tc = useTranslations("common");
  const tooltipLabel = disabled ? tc("comingSoon", { label }) : label;
  const shouldAnimate = useUiStore((s) => s.effectiveAnimationMode) !== "off";

  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          onClick={onClick}
          aria-label={tooltipLabel}
          className={cn(
            "flex size-10 items-center justify-center rounded-lg transition-colors",
            disabled
              ? "cursor-not-allowed text-sidebar-foreground/30"
              : "text-sidebar-foreground/70 hover:bg-sidebar-foreground/10 active:bg-sidebar-foreground/15 hover:text-sidebar-foreground",
            active && "bg-sidebar-accent text-sidebar-foreground active:bg-sidebar-accent/80",
          )}
        >
          {icon}
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="right"
          sideOffset={8}
          className={cn(
            "rounded-md bg-popover px-2.5 py-1.5 text-xs font-medium text-popover-foreground shadow-md border border-border",
            shouldAnimate && "animate-in fade-in-0 zoom-in-95",
          )}
        >
          {tooltipLabel}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function useResolvedTheme() {
  const theme = useUiStore((s) => s.theme);
  if (theme === "system") {
    if (typeof window === "undefined") return "light";
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return theme;
}

const THEME_STORAGE_KEY = "rav-theme";

export function NavRail() {
  const t = useTranslations("nav");
  const { status: wsStatus, failCount: wsFailCount } = useWsStatus();
  const viewMode = useUiStore((s) => s.viewMode);
  const setViewMode = useUiStore((s) => s.setViewMode);
  const setTheme = useUiStore((s) => s.setTheme);
  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const updatePrefs = useUpdateDisplayPreferences();
  const resolvedTheme = useResolvedTheme();

  const toggleTheme = useCallback((event: NavButtonClickEvent) => {
    const next = resolvedTheme === "dark" ? "light" : "dark";
    runThemeSpreadTransition({
      mode: effectiveAnimationMode,
      trigger: "explicit",
      origin: { x: event.clientX, y: event.clientY },
      applyTheme: () => setTheme(next),
      nextTheme: next,
    });
    localStorage.setItem(THEME_STORAGE_KEY, next);
    updatePrefs.mutate({ theme: next });
  }, [effectiveAnimationMode, resolvedTheme, setTheme, updatePrefs]);


  return (
    <Tooltip.Provider delayDuration={400}>
      {/* From lg: only; phones and the compact desktop layout have the bottom tab bar. */}
      <div className="relative hidden lg:flex h-full w-14 flex-col items-center border-r border-border bg-sidebar py-3">
        {/* Logo */}
        {/* The logo goes to the inbox, as in most mail apps. */}
        <button
          type="button"
          aria-label={t("inbox")}
          title={t("inbox")}
          onClick={() => {
            setViewMode("mail");
            useUiStore.getState().setActiveFolder("INBOX");
          }}
          className="mb-4 flex size-10 items-center justify-center rounded-lg transition-opacity hover:opacity-80"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- static export, plain SVG */}
          <img src="/icon.svg" alt="" className="size-8" />
        </button>

        {/* Top actions */}
        <div className="flex flex-col items-center gap-1">
          <NavButton
            icon={<Mail className="size-5" />}
            label={t("mail")}
            active={viewMode === "mail"}
            onClick={() => setViewMode("mail")}
          />
          {/* Compose - primary action, visually distinct from nav destinations */}
          <Tooltip.Root>
            <Tooltip.Trigger asChild>
              <button
                type="button"
                onClick={() => useComposeStore.getState().openCompose()}
                aria-label={t("composeNewMessage")}
                className="group my-1 flex size-10 items-center justify-center rounded-full bg-primary/15 text-primary transition-colors hover:bg-primary/25 active:bg-primary/30"
              >
                <PenSquare className="size-5" />
              </button>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content
                side="right"
                sideOffset={8}
                className={cn(
                  "rounded-md bg-popover px-2.5 py-1.5 text-xs font-medium text-popover-foreground shadow-md border border-border",
                  effectiveAnimationMode !== "off" && "animate-in fade-in-0 zoom-in-95",
                )}
              >
                {t("composeNewMessageShortcut")}
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
          <NavButton
            icon={<Users className="size-5" />}
            label={t("contacts")}
            active={viewMode === "contacts"}
            onClick={() => setViewMode(viewMode === "contacts" ? "mail" : "contacts")}
          />
          {/* The calendar is its own app; the line sets it apart from mail. */}
          <div aria-hidden className="my-1.5 h-px w-8 bg-border" />
          <NavButton
            icon={<Calendar className="size-5" />}
            label={t("calendar")}
            active={viewMode === "calendar"}
            onClick={() => setViewMode(viewMode === "calendar" ? "mail" : "calendar")}
          />
          <NavButton
            icon={<ListTodo className="size-5" />}
            label={t("tasks")}
            active={viewMode === "tasks"}
            onClick={() => setViewMode(viewMode === "tasks" ? "mail" : "tasks")}
          />
        </div>

        {/* Spacer */}
        <div className="flex-1" />

        <ConnectionStatus status={wsStatus} failCount={wsFailCount} />

        {/* Bottom actions */}
        <div className="flex flex-col items-center gap-1">
          <NavButton
            icon={
              resolvedTheme === "dark" ? (
                <Sun className="size-5" />
              ) : (
                <Moon className="size-5" />
              )
            }
            label={resolvedTheme === "dark" ? t("lightMode") : t("darkMode")}
            onClick={toggleTheme}
          />
          {/* Keyboard shortcuts and sign-out live under Settings → Account. */}
          <NavButton
            icon={<Settings className="size-5" />}
            label={t("settings")}
            active={viewMode === "settings"}
            onClick={() => setViewMode(viewMode === "settings" ? "mail" : "settings")}
          />
        </div>

      </div>
    </Tooltip.Provider>
  );
}
