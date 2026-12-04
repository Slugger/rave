"use client";

import { useMemo } from "react";
import { AlertDialog } from "radix-ui";
import { AnimatePresence } from "framer-motion";
import { createFadeSlideVariants, createScaleFadeVariants } from "@/lib/motion/variants";
import { AnimatedDiv } from "@/lib/motion/AnimatedDiv";
import { useUiStore } from "@/stores/useUiStore";
import { useTranslations } from "@/lib/i18n";

interface AttachmentReminderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

/** "You mentioned an attachment but none is added" before a send goes. */
export function AttachmentReminderDialog({
  open,
  onOpenChange,
  onConfirm,
}: AttachmentReminderDialogProps) {
  const t = useTranslations("compose");
  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const overlayMotionProps = useMemo(() => createFadeSlideVariants(effectiveAnimationMode, "y"), [effectiveAnimationMode]);
  const contentMotionProps = useMemo(() => createScaleFadeVariants(effectiveAnimationMode), [effectiveAnimationMode]);

  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AnimatePresence>
          {open ? (
            <>
              <AlertDialog.Overlay asChild>
                <AnimatedDiv
                  data-testid="attachment-reminder-overlay-transition"
                  variants={overlayMotionProps}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="fixed inset-0 z-50 bg-black/40"
                />
              </AlertDialog.Overlay>
              <AlertDialog.Content asChild>
                <AnimatedDiv
                  data-testid="attachment-reminder-content-transition"
                  variants={contentMotionProps}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-background p-6 shadow-2xl"
                >
                  <AlertDialog.Title className="text-base font-semibold">
                    {t("attachmentReminder.title")}
                  </AlertDialog.Title>
                  <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">
                    {t("attachmentReminder.description")}
                  </AlertDialog.Description>
                  <div className="mt-6 flex justify-end gap-3">
                    <AlertDialog.Cancel asChild>
                      <button className="rounded-lg px-4 py-2 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
                        {t("attachmentReminder.goBack")}
                      </button>
                    </AlertDialog.Cancel>
                    <AlertDialog.Action asChild>
                      <button
                        onClick={onConfirm}
                        className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                      >
                        {t("sendAnyway")}
                      </button>
                    </AlertDialog.Action>
                  </div>
                </AnimatedDiv>
              </AlertDialog.Content>
            </>
          ) : null}
        </AnimatePresence>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
