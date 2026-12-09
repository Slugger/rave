"use client";

import { useState, type FormEvent } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiPost } from "@/lib/api";
import { ApiRequestError, errorMessage } from "@/lib/apiErrors";
import { LOGIN_INPUT_PROPS } from "@/lib/loginInput";
import { useTranslations } from "@/lib/i18n";

/** `GET /api/setup` (backend routes/setup.rs). */
export interface SetupStatus {
  needed: boolean;
  passwordMinLength: number;
  loginRequireAddress: boolean;
}

interface Props {
  status: SetupStatus;
  /** The administrator exists: on to the sign-in with these. */
  onCreated: (login: string, password: string) => void;
  /** The page is gone (someone was quicker, or users exist): the sign-in. */
  onClosed: () => void;
}

/**
 * Shown instead of the sign-in while the server has no users at all: makes
 * the first administrator. The setup code is in the server's log, so only
 * whoever can read that log can take a fresh install.
 */
export function FirstAdminSetup({ status, onCreated, onClosed }: Props) {
  const t = useTranslations("auth.setup");
  const [code, setCode] = useState("");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const min = status.passwordMinLength;
  const mismatch = confirm.length > 0 && password !== confirm;
  const tooShort = password.length > 0 && [...password].length < min;
  const canSubmit =
    code.trim().length > 0 && login.trim().length > 0 && password.length > 0 && password === confirm && !tooShort && !busy;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const created = await apiPost<{ login: string }>("/setup", { code: code.trim(), login: login.trim(), password });
      onCreated(created.login, password);
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiRequestError) {
        switch (err.code) {
          case "SETUP_CLOSED":
            onClosed();
            return;
          case "SETUP_CODE_INVALID":
            setError(t("codeInvalid"));
            return;
          case "SETUP_LOGIN_NOT_ADMIN":
            setError(t("loginNotAdmin"));
            return;
          case "LOGIN_NOT_ADDRESS":
            setError(t("loginNotAddress"));
            return;
          case "INVALID_LOGIN":
            setError(t("invalidLogin"));
            return;
          case "INVALID_NEW_PASSWORD":
            setError(t("tooShort", { min }));
            return;
          case "SETUP_RECORD_FAILED":
            // Made, but not recorded as administrator: say how to keep them one.
            setError(t("recordFailed", { login: err.detail ?? login.trim() }));
            return;
        }
      }
      setError(errorMessage(err));
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-bold tracking-tight text-foreground">Rave</h1>
        </div>
        <Card className="rounded-lg">
          <CardHeader>
            <CardTitle className="text-lg">{t("title")}</CardTitle>
            <CardDescription>{t("description")}</CardDescription>
          </CardHeader>
          <CardContent>
            {error && (
              <div role="alert" className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive wrap-anywhere">
                {error}
              </div>
            )}
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="setup-code">{t("code")}</Label>
                <Input
                  id="setup-code"
                  type="text"
                  autoComplete="one-time-code"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoFocus
                  required
                  disabled={busy}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="font-mono"
                  aria-describedby="setup-code-hint"
                />
                <p id="setup-code-hint" className="text-xs text-muted-foreground">
                  {t("codeHint")}
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="setup-login">{t("login")}</Label>
                <Input
                  id="setup-login"
                  {...LOGIN_INPUT_PROPS}
                  autoComplete="username"
                  required
                  disabled={busy}
                  value={login}
                  onChange={(e) => setLogin(e.target.value)}
                  aria-describedby="setup-login-hint"
                />
                <p id="setup-login-hint" className="text-xs text-muted-foreground">
                  {status.loginRequireAddress ? t("loginHintAddress") : t("loginHint")}
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="setup-password">{t("password")}</Label>
                <Input
                  id="setup-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  disabled={busy}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={tooShort}
                  aria-describedby="setup-password-hint"
                />
                <p id="setup-password-hint" className={tooShort ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                  {t("passwordHint", { min })}
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="setup-confirm">{t("confirm")}</Label>
                <Input
                  id="setup-confirm"
                  type="password"
                  autoComplete="new-password"
                  required
                  disabled={busy}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  aria-invalid={mismatch}
                />
                {mismatch && <p className="text-xs text-destructive">{t("mismatch")}</p>}
              </div>
              <Button type="submit" className="w-full" size="lg" disabled={!canSubmit}>
                {busy ? t("creating") : t("submit")}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
