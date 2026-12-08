"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";

/**
 * Before synced tasks leave their source (Tasks switched off, a list switched
 * off, the account removed): one clear choice, keep by default. Kept tasks stay
 * in Rave as a local list ("<list> (from <account>)"); removed ones leave Rave
 * only. Nothing changes on the server either way.
 */
export function DetachChoice({
  message,
  confirmLabel,
  pending,
  destructive,
  onConfirm,
  onCancel,
  labels,
}: {
  /** What is about to happen ("Switch off tasks for Work?"). */
  message: string;
  confirmLabel: string;
  pending?: boolean;
  destructive?: boolean;
  onConfirm: (keep: boolean) => void;
  onCancel: () => void;
  /** Other words than the tasks' (contacts): legend, keep, keepHint, remove, removeHint. */
  labels?: { legend: string; keep: string; keepHint: string; remove: string; removeHint: string };
}) {
  const tt = useTranslations("tasks.detach");
  const t = (k: "legend" | "keep" | "keepHint" | "remove" | "removeHint") => labels?.[k] ?? tt(k);
  const tc = useTranslations("common");
  const [keep, setKeep] = useState(true);
  return (
    <div role="alertdialog" aria-label={message} className="space-y-2 rounded-md border border-border bg-muted/60 p-3 text-sm" data-testid="detach-choice">
      <p className="font-medium">{message}</p>
      <fieldset className="space-y-1.5">
        <legend className="sr-only">{t("legend")}</legend>
        <label className="flex cursor-pointer items-start gap-2">
          <input type="radio" name="detach" className="mt-0.5" checked={keep} onChange={() => setKeep(true)} />
          <span>
            <span className="block">{t("keep")}</span>
            <span className="block text-xs text-muted-foreground">{t("keepHint")}</span>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-2">
          <input type="radio" name="detach" className="mt-0.5" checked={!keep} onChange={() => setKeep(false)} />
          <span>
            <span className="block">{t("remove")}</span>
            <span className="block text-xs text-muted-foreground">{t("removeHint")}</span>
          </span>
        </label>
      </fieldset>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          {tc("cancel")}
        </Button>
        <Button type="button" variant={destructive ? "destructive" : "default"} size="sm" disabled={pending} onClick={() => onConfirm(keep)}>
          {pending && <Loader2 className="size-4 animate-spin" />}
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}
