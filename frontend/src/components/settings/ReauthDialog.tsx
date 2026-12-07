"use client";

import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Loader2, X } from "lucide-react";
import { ApiRequestError, errorMessage } from "@/lib/apiErrors";
import { reauthenticateSecurity, reauthPasskeyAnswer, useSecurityReauthStore, type Reauthenticate, type ReauthStore } from "@/hooks/useReauth";
import { useMfaStatus } from "@/hooks/useMfa";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTranslations } from "@/lib/i18n";

/** A centred modal over the page; Escape and the backdrop close it. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const tc = useTranslations("common");
  const titleId = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-10 w-full max-w-sm rounded-lg border border-border bg-background p-6 shadow-xl"
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          <Button variant="ghost" size="icon-sm" onClick={onClose} className="text-muted-foreground" aria-label={tc("close")}>
            <X className="size-4" />
          </Button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/**
 * The password again, and the second factor when the account has one: the
 * authenticator app's code, or a passkey (a second-factor one, or a
 * passwordless one when that is the only factor). Shown while `store` asks
 * (see `withReauth`).
 */
export function ReauthPrompt({
  store,
  reauthenticate,
  title,
  description,
  idPrefix,
}: {
  store: ReauthStore;
  reauthenticate: Reauthenticate;
  title: string;
  description: string;
  idPrefix: string;
}) {
  const t = useTranslations("settings.admin.reauth");
  const tc = useTranslations("common");
  const open = store((s) => s.pending !== null);
  const finish = store((s) => s.finish);
  const { data: mfa } = useMfaStatus();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [askCode, setAskCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const needCode = askCode || (mfa?.totp_enabled ?? false);
  const [askPasskey, setAskPasskey] = useState(false);
  const canPasskey =
    askPasskey ||
    (mfa?.second_factor_count ?? 0) > 0 ||
    (!(mfa?.totp_enabled ?? false) && (mfa?.passkey_count ?? 0) > 0);
  // With only a passkey, Continue confirms with it.
  const passkeyOnly = canPasskey && !needCode;

  const close = (ok: boolean) => {
    setPassword("");
    setCode("");
    setError(null);
    finish(ok);
  };

  async function confirm(withPasskey: boolean) {
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (withPasskey) await reauthenticate(password, undefined, await reauthPasskeyAnswer());
      else await reauthenticate(password, needCode ? code : undefined);
      close(true);
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === "TOTP_REQUIRED") setAskCode(true);
      if (err instanceof ApiRequestError && err.code === "PASSKEY_REQUIRED") setAskPasskey(true);
      setError(err instanceof ApiRequestError || !withPasskey ? errorMessage(err) : t("passkeyNotCompleted"));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void confirm(passkeyOnly);
  }

  if (!open) return null;
  return (
    <Modal title={title} onClose={() => close(false)}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted-foreground">{description}</p>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-password`}>{t("password")}</Label>
          <Input
            id={`${idPrefix}-password`}
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
          />
        </div>
        {needCode && (
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-code`}>{t("code")}</Label>
            <Input
              id={`${idPrefix}-code`}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))}
              disabled={busy}
              className="font-mono tracking-widest"
            />
          </div>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => close(false)} disabled={busy}>
            {tc("cancel")}
          </Button>
          {canPasskey && !passkeyOnly && (
            <Button type="button" variant="outline" size="sm" disabled={!password || busy} onClick={() => void confirm(true)}>
              {t("usePasskey")}
            </Button>
          )}
          <Button type="submit" size="sm" disabled={!password || (needCode && code.length !== 6) || busy}>
            {busy && <Loader2 className="size-3.5 animate-spin" />}
            {passkeyOnly ? t("usePasskey") : tc("continue")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Settings → Security: asked for when a change to how one signs in answers
 * REAUTH_REQUIRED (see `securityCall`).
 */
export function SecurityReauthDialog() {
  const t = useTranslations("settings.security.reauth");
  return (
    <ReauthPrompt
      store={useSecurityReauthStore}
      reauthenticate={reauthenticateSecurity}
      title={t("title")}
      description={t("description")}
      idPrefix="security-reauth"
    />
  );
}
