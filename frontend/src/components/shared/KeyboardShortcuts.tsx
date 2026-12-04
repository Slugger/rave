"use client";

import { useMemo } from "react";
import { Dialog } from "radix-ui";
import { AnimatePresence } from "framer-motion";
import { createFadeSlideVariants, createScaleFadeVariants } from "@/lib/motion/variants";
import { AnimatedDiv } from "@/lib/motion/AnimatedDiv";
import { useUiStore } from "@/stores/useUiStore";
import { useTranslations } from "@/lib/i18n";

const shortcuts = [
  { keys: ["⌘", "K"], description: "search" },
  { keys: ["⌘", "P"], description: "commandPalette" },
  { keys: ["⌘", "K"], description: "searchSettings" },
  { keys: ["C"], description: "compose" },
  { keys: ["R"], description: "reply" },
  { keys: ["F"], description: "forward" },
  { keys: ["J", "/", "↓"], description: "nextMessage" },
  { keys: ["K", "/", "↑"], description: "previousMessage" },
  { keys: ["E"], description: "archive" },
  { keys: ["B"], description: "snooze" },
  { keys: ["S"], description: "toggleStar" },
  { keys: ["U"], description: "toggleRead" },
  { keys: ["Delete"], description: "delete" },
  { keys: ["Escape"], description: "close" },
  { keys: ["?"], description: "showReference" },
] as const;

export function KeyboardShortcuts() {
  const t = useTranslations("shortcuts");
  const tc = useTranslations("common");
  const open = useUiStore((s) => s.shortcutsOpen);
  const setOpen = useUiStore((s) => s.setShortcutsOpen);
  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const overlayMotionProps = useMemo(() => createFadeSlideVariants(effectiveAnimationMode, "y"), [effectiveAnimationMode]);
  const contentMotionProps = useMemo(() => createScaleFadeVariants(effectiveAnimationMode), [effectiveAnimationMode]);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal forceMount>
        <AnimatePresence>
          {open ? (
            <>
              <Dialog.Overlay asChild>
                <AnimatedDiv
                  data-testid="keyboard-shortcuts-overlay-transition"
                  variants={overlayMotionProps}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="fixed inset-0 z-50 bg-black/40"
                />
              </Dialog.Overlay>
              <Dialog.Content asChild>
                <AnimatedDiv
                  data-testid="keyboard-shortcuts-content-transition"
                  variants={contentMotionProps}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-background p-6 shadow-2xl"
                >
                  <Dialog.Title className="mb-4 text-lg font-semibold">
                    {t("title")}
                  </Dialog.Title>
                  <Dialog.Description className="sr-only">
                    {t("description")}
                  </Dialog.Description>
                  <div className="space-y-2">
                    {shortcuts.map((s) => (
                      <div
                        key={s.description}
                        className="flex items-center justify-between py-1.5"
                      >
                        <span className="text-sm text-foreground">{t(`actions.${s.description}`)}</span>
                        <div className="flex items-center gap-1">
                          {s.keys.map((key, i) => (
                            <span key={i}>
                              {key === "/" ? (
                                <span className="px-1 text-xs text-muted-foreground">/</span>
                              ) : (
                                <kbd className="inline-flex min-w-[24px] items-center justify-center rounded-md border border-border bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                                  {key}
                                </kbd>
                              )}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                  <Dialog.Close asChild>
                    <button className="mt-4 w-full rounded-lg bg-accent py-2 text-sm text-accent-foreground hover:bg-accent/80">
                      {tc("close")}
                    </button>
                  </Dialog.Close>
                </AnimatedDiv>
              </Dialog.Content>
            </>
          ) : null}
        </AnimatePresence>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
