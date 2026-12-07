"use client";

import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, Loader2, X } from "lucide-react";
import { ApiRequestError, errorMessage } from "@/lib/apiErrors";
import { reauthenticate, reauthenticateWithPasskey, useReauthStore } from "@/hooks/useAdmin";
import { useMfaStatus } from "@/hooks/useMfa";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTranslations } from "@/lib/i18n";
import type { OneTimePassword } from "@/types/admin";

/** A centred modal over the page; Escape and the backdrop close it. */
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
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
 * Asked for when an admin call answers REAUTH_REQUIRED (see `adminCall`):
 * the password, and the second factor when the administrator has one (the
 * authenticator app's code, or a passkey for two-step verification).
 */
export function ReauthDialog() {
  const t = useTranslations("settings.admin.reauth");
  const tc = useTranslations("common");
  const open = useReauthStore((s) => s.pending !== null);
  const finish = useReauthStore((s) => s.finish);
  const { data: mfa } = useMfaStatus();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [askCode, setAskCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const needCode = askCode || (mfa?.totp_enabled ?? false);
  const [askPasskey, setAskPasskey] = useState(false);
  const canPasskey = askPasskey || (mfa?.second_factor_count ?? 0) > 0;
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
      if (withPasskey) await reauthenticateWithPasskey(password);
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
    <Modal title={t("title")} onClose={() => close(false)}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted-foreground">{t("description")}</p>
        <div className="space-y-1.5">
          <Label htmlFor="admin-reauth-password">{t("password")}</Label>
          <Input
            id="admin-reauth-password"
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
            <Label htmlFor="admin-reauth-code">{t("code")}</Label>
            <Input
              id="admin-reauth-code"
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

/** Add user: the login. The password comes back from the server. */
export function AddUserDialog({
  onAdd,
  onClose,
}: {
  onAdd: (login: string) => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations("settings.admin");
  const tc = useTranslations("common");
  const [login, setLogin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!login.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd(login.trim().toLowerCase());
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal title={t("addTitle")} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted-foreground">{t("addDescription")}</p>
        <div className="space-y-1.5">
          <Label htmlFor="admin-add-login">{t("login")}</Label>
          <Input
            id="admin-add-login"
            type="email"
            autoComplete="off"
            autoFocus
            placeholder="anna@example.com"
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            disabled={busy}
          />
        </div>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={busy}>
            {tc("cancel")}
          </Button>
          <Button type="submit" size="sm" disabled={!login.trim() || busy}>
            {busy && <Loader2 className="size-3.5 animate-spin" />}
            {t("addUser")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** A generated password, shown this once (the server keeps no copy to show again). */
export function OneTimePasswordDialog({ otp, onClose }: { otp: OneTimePassword; onClose: () => void }) {
  const t = useTranslations("settings.admin");
  const tc = useTranslations("common");
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(otp.password);
      setCopied(true);
    } catch {
      // The password stays selectable to copy by hand.
    }
  }

  return (
    <Modal title={t("oneTimeTitle")} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{t("oneTimeDescription", { login: otp.login })}</p>
        <div className="flex items-center gap-2">
          <code
            data-testid="one-time-password"
            className="min-w-0 flex-1 select-all break-all rounded-md border border-border bg-muted px-3 py-2 font-mono text-sm"
          >
            {otp.password}
          </code>
          <Button variant="outline" size="sm" onClick={copy} aria-label={tc("copy")}>
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied ? tc("copied") : tc("copy")}
          </Button>
        </div>
        <p role="note" className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
          {t("oneTimeNote")}
        </p>
        <div className="flex justify-end">
          <Button size="sm" onClick={onClose}>
            {tc("done")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Delete, or Delete now: the administrator types the login before the
 * button works (the server checks it too).
 */
export function DeleteUserDialog({
  login,
  title,
  description,
  onDelete,
  onClose,
}: {
  login: string;
  title: string;
  description: string;
  onDelete: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations("settings.admin");
  const tc = useTranslations("common");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim().toLowerCase() === login;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted-foreground">{description}</p>
        <div className="space-y-1.5">
          <Label htmlFor="admin-delete-confirm">{t("confirmLogin", { login })}</Label>
          <Input
            id="admin-delete-confirm"
            type="text"
            autoComplete="off"
            autoFocus
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            disabled={busy}
          />
        </div>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={busy}>
            {tc("cancel")}
          </Button>
          <Button type="submit" variant="destructive" size="sm" disabled={!matches || busy}>
            {busy && <Loader2 className="size-3.5 animate-spin" />}
            {t("deleteConfirm")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
