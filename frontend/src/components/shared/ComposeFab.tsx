"use client";

import { PenSquare, Plus } from "lucide-react";
import { useCalendarStore } from "@/stores/useCalendarStore";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useComposeStore } from "@/stores/useComposeStore";
import { useUiStore } from "@/stores/useUiStore";
import { useBottomTabs } from "./BottomTabBar";

export function ComposeFab() {
  const isMobile = useIsMobile();
  const { data: prefs } = useDisplayPreferences();
  const openCompose = useComposeStore((s) => s.openCompose);
  const hasTabBar = useBottomTabs().length > 1;
  const drawerOpen = useUiStore((s) => s.mobilePanelView === "sidebar");
  const viewMode = useUiStore((s) => s.viewMode);
  const openEventForm = useCalendarStore((s) => s.openEventForm);

  if (!isMobile) return null;
  // Hidden while the folder drawer is open (it would sit on top of it).
  if (drawerOpen) return null;
  // Mail: write a message. Calendar: a new event (as in calendar apps).
  // Contacts and Settings: no floating button.
  const inCalendar = viewMode === "calendar";
  if (viewMode !== "mail" && !inCalendar) return null;
  if (!inCalendar && prefs?.mobile_compose === "tab") return null;

  return (
    <button
      type="button"
      onClick={() => (inCalendar ? openEventForm() : openCompose())}
      aria-label={inCalendar ? "New event" : "Compose"}
      className="md:hidden fixed z-30 flex items-center justify-center size-14 rounded-full bg-primary text-primary-foreground shadow-lg"
      style={{ bottom: `calc(env(safe-area-inset-bottom) + ${hasTabBar ? 72 : 16}px)`, right: "1rem" }}
    >
      {inCalendar ? <Plus className="size-7" /> : <PenSquare className="size-6" />}
    </button>
  );
}
