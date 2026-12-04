"use client";

import { useEffect } from "react";
import { SnoozePicker } from "./SnoozeMenu";
import { useTranslations } from "@/lib/i18n";

/** The snooze picker as a sheet from the bottom of the screen (phones, after a swipe). */
export function SnoozeSheet({
  subject,
  onPick,
  onClose,
}: {
  subject: string;
  onPick: (at: Date) => void;
  onClose: () => void;
}) {
  const t = useTranslations("snooze");
  const tc = useTranslations("common");
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end" role="dialog" aria-modal="true" aria-label={t("snooze")}>
      <button type="button" aria-label={tc("close")} className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative rounded-t-xl border-t border-border bg-popover pb-[env(safe-area-inset-bottom)] shadow-lg">
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-muted-foreground/30" />
        <p className="truncate px-3 pt-2 text-sm font-medium">{subject || t("noSubject")}</p>
        <SnoozePicker onPick={onPick} />
      </div>
    </div>
  );
}
