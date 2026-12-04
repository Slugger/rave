"use client";

import { useState } from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useChangePassword } from "@/hooks/usePassword";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTranslations } from "@/lib/i18n";

interface ChangePasswordCardProps {
  /** Enrolled passkeys; they are removed by a password change. */
  passkeyCount: number;
  /** Passkey-only accounts must turn that off first (the server refuses otherwise). */
  passkeyOnly: boolean;
}

export function ChangePasswordCard({ passkeyCount, passkeyOnly }: ChangePasswordCardProps) {
  const change = useChangePassword();
  const t = useTranslations("settings.password");
  const tc = useTranslations("common");
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmNext, setConfirmNext] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mismatch = confirmNext.length > 0 && next !== confirmNext;
  const canSubmit = current.length > 0 && next.length > 0 && next === confirmNext && !change.isPending;

  function reset() {
    setOpen(false);
    setCurrent("");
    setNext("");
    setConfirmNext("");
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);
    try {
      const result = await change.mutateAsync({ current_password: current, new_password: next });
      reset();
      toast.success(t("changed"));
      if (!result.verified) {
        toast.warning(t("notVerified"));
      }
      if (result.passkeysRemoved > 0) {
        toast.info(t("passkeysRemoved", { count: result.passkeysRemoved }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("failed"));
    }
  }

  return (
    <div id="setting-password" className="scroll-mt-6 p-4">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 rounded-md p-1.5 bg-muted text-muted-foreground">
          <KeyRound className="size-4" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium">{t("title")}</div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("description")}
          </p>
        </div>
      </div>

      {passkeyOnly ? (
        <p className="mt-4 text-xs text-muted-foreground">
          {t("passkeyOnly")}
        </p>
      ) : !open ? (
        <div className="mt-4">
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            {t("change")}
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-4 space-y-3 max-w-sm">
          <div className="space-y-1.5">
            <Label htmlFor="current-password">{t("current")}</Label>
            <Input
              id="current-password"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              disabled={change.isPending}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-password">{t("new")}</Label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              disabled={change.isPending}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="confirm-new-password">{t("confirm")}</Label>
            <Input
              id="confirm-new-password"
              type="password"
              autoComplete="new-password"
              value={confirmNext}
              onChange={(e) => setConfirmNext(e.target.value)}
              disabled={change.isPending}
              aria-invalid={mismatch}
            />
            {mismatch && <p className="text-xs text-destructive">{t("mismatch")}</p>}
          </div>

          {passkeyCount > 0 && (
            <p className="text-xs text-muted-foreground">
              {t("passkeysWillBeRemoved", { count: passkeyCount })}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {t("othersSignedOut")}
          </p>

          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}

          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={!canSubmit}>
              {change.isPending && <Loader2 className="size-3.5 animate-spin" />}
              {t("change")}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={reset} disabled={change.isPending}>
              {tc("cancel")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
