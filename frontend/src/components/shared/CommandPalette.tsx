"use client";

import { useMemo } from "react";
import { Command } from "cmdk";
import { Dialog } from "radix-ui";
import { AnimatePresence } from "framer-motion";
import {
  PenSquare,
  Inbox,
  Send,
  FileText,
  Trash2,
  Search,
  Moon,
  Sun,
  Settings,
  Users,
  Keyboard,
  ListTodo,
} from "lucide-react";
import { useUiStore } from "@/stores/useUiStore";
import { useComposeStore } from "@/stores/useComposeStore";
import { useUpdateDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { runThemeSpreadTransition } from "@/lib/motion/theme-spread";
import { createFadeSlideVariants, createScaleFadeVariants } from "@/lib/motion/variants";
import { AnimatedDiv } from "@/lib/motion/AnimatedDiv";
import { useTranslations } from "@/lib/i18n";

function useResolvedTheme() {
  const theme = useUiStore((s) => s.theme);
  if (theme === "system") {
    if (typeof window === "undefined") return "light";
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return theme;
}

const THEME_STORAGE_KEY = "rav-theme";

export function CommandPalette() {
  const t = useTranslations("commandPalette");
  const open = useUiStore((s) => s.commandPaletteOpen);
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setTheme = useUiStore((s) => s.setTheme);
  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const overlayMotionProps = useMemo(() => createFadeSlideVariants(effectiveAnimationMode, "y"), [effectiveAnimationMode]);
  const contentMotionProps = useMemo(() => createScaleFadeVariants(effectiveAnimationMode), [effectiveAnimationMode]);
  const updatePrefs = useUpdateDisplayPreferences();
  const resolvedTheme = useResolvedTheme();

  const runAndClose = (fn: () => void) => {
    fn();
    setOpen(false);
  };

  const toggleTheme = () => {
    const next = resolvedTheme === "dark" ? "light" : "dark";
    runThemeSpreadTransition({
      mode: effectiveAnimationMode,
      trigger: "explicit",
      applyTheme: () => setTheme(next),
      nextTheme: next,
    });
    localStorage.setItem(THEME_STORAGE_KEY, next);
    updatePrefs.mutate({ theme: next });
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal forceMount>
        <AnimatePresence>
          {open ? (
            <>
              <Dialog.Overlay asChild>
                <AnimatedDiv
                  key="command-palette-overlay"
                  data-testid="command-palette-overlay-transition"
                  variants={overlayMotionProps}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="fixed inset-0 z-50 bg-black/40"
                />
              </Dialog.Overlay>
              <Dialog.Content asChild>
                <AnimatedDiv
                  data-testid="command-palette-content-transition"
                  variants={contentMotionProps}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="fixed left-1/2 top-[20%] z-50 w-full max-w-lg -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-background shadow-2xl"
                >
                  <Command className="flex flex-col" label={t("title")}>
            <div className="flex items-center border-b border-border px-3">
              <Search className="mr-2 size-4 shrink-0 text-muted-foreground" />
              <Command.Input
                placeholder={t("placeholder")}
                className="flex-1 bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground/50"
              />
            </div>
            <Command.List className="max-h-[min(480px,55vh)] overflow-y-auto p-2">
              <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">
                {t("noResults")}
              </Command.Empty>

              <Command.Group heading={t("actions")} className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground">
                <CommandItem
                  icon={<PenSquare className="size-4" />}
                  onSelect={() => runAndClose(() => useComposeStore.getState().openCompose())}
                >
                  {t("composeNewEmail")}
                </CommandItem>
                <CommandItem
                  icon={<Search className="size-4" />}
                  onSelect={() =>
                    runAndClose(() => {
                      setTimeout(() => {
                        (document.querySelector("[data-search-input]") as HTMLElement)?.focus();
                      }, 0);
                    })
                  }
                >
                  {t("searchEmails")}
                </CommandItem>
                <CommandItem
                  icon={resolvedTheme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
                  onSelect={() => runAndClose(toggleTheme)}
                >
                  {t("toggleDarkMode")}
                </CommandItem>
                <CommandItem
                  icon={<Keyboard className="size-4" />}
                  onSelect={() =>
                    runAndClose(() => useUiStore.getState().setShortcutsOpen(true))
                  }
                >
                  {t("keyboardShortcuts")}
                </CommandItem>
              </Command.Group>

              <Command.Group heading={t("navigate")} className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground">
                <CommandItem
                  icon={<Inbox className="size-4" />}
                  onSelect={() =>
                    runAndClose(() => {
                      useUiStore.getState().setViewMode("mail");
                      useUiStore.getState().setActiveFolder("INBOX");
                    })
                  }
                >
                  {t("goToInbox")}
                </CommandItem>
                <CommandItem
                  icon={<Send className="size-4" />}
                  onSelect={() =>
                    runAndClose(() => {
                      useUiStore.getState().setViewMode("mail");
                      useUiStore.getState().setActiveFolder("Sent");
                    })
                  }
                >
                  {t("goToSent")}
                </CommandItem>
                <CommandItem
                  icon={<FileText className="size-4" />}
                  onSelect={() =>
                    runAndClose(() => {
                      useUiStore.getState().setViewMode("mail");
                      useUiStore.getState().setActiveFolder("Drafts");
                    })
                  }
                >
                  {t("goToDrafts")}
                </CommandItem>
                <CommandItem
                  icon={<Trash2 className="size-4" />}
                  onSelect={() =>
                    runAndClose(() => {
                      useUiStore.getState().setViewMode("mail");
                      useUiStore.getState().setActiveFolder("Trash");
                    })
                  }
                >
                  {t("goToTrash")}
                </CommandItem>
                <CommandItem
                  icon={<Settings className="size-4" />}
                  onSelect={() =>
                    runAndClose(() => useUiStore.getState().setViewMode("settings"))
                  }
                >
                  {t("openSettings")}
                </CommandItem>
                <CommandItem
                  icon={<Users className="size-4" />}
                  onSelect={() =>
                    runAndClose(() => useUiStore.getState().setViewMode("contacts"))
                  }
                >
                  {t("openContacts")}
                </CommandItem>
                <CommandItem
                  icon={<ListTodo className="size-4" />}
                  onSelect={() =>
                    runAndClose(() => useUiStore.getState().setViewMode("tasks"))
                  }
                >
                  {t("openTasks")}
                </CommandItem>
              </Command.Group>
            </Command.List>
                  </Command>
                </AnimatedDiv>
              </Dialog.Content>
            </>
          ) : null}
        </AnimatePresence>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function CommandItem({
  children,
  icon,
  onSelect,
}: {
  children: React.ReactNode;
  icon: React.ReactNode;
  onSelect: () => void;
}) {
  return (
    <Command.Item
      onSelect={onSelect}
      className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm text-foreground aria-selected:bg-accent aria-selected:text-accent-foreground"
    >
      <span className="text-muted-foreground">{icon}</span>
      {children}
    </Command.Item>
  );
}
