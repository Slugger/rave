"use client";

import { useState, type FormEvent, useRef, useMemo } from "react";
import { Dialog } from "radix-ui";
import { AnimatePresence } from "framer-motion";
import { X, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiPost, fetchAccounts } from "@/lib/api";
import { useAuthStore } from "@/stores/useAuthStore";
import { useQueryClient } from "@tanstack/react-query";
import { useUiStore } from "@/stores/useUiStore";
import type { UiState } from "@/stores/useUiStore";
import { createFadeSlideVariants, createScaleFadeVariants } from "@/lib/motion/variants";
import { AnimatedDiv } from "@/lib/motion/AnimatedDiv";
import { dropCache } from "@/lib/persistCache";
import { ApiRequestError, errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { webauthnAvailable } from "@/lib/webauthn";
import {
  isMfaRequired,
  mfaMethods,
  PasskeyNotCompleted,
  signInWithPasskey,
  fetchPasskeyChallenge,
} from "@/lib/secondFactorSignIn";
import type { LoginResponse, LoginSuccess, SecondFactorChallenge, SecondFactorMethod } from "@/types/mfa";
import { LOGIN_INPUT_PROPS } from "@/lib/loginInput";

function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp(`(^| )${name}=([^;]+)`));
  return match ? match[2] : null;
}

interface AddAccountModalProps {
  open: boolean;
  onClose: () => void;
}

export function AddAccountModal({ open, onClose }: AddAccountModalProps) {
  const t = useTranslations("auth");
  const ta = useTranslations("accounts");
  const tc = useTranslations("common");
  const setAccounts = useAuthStore((s) => s.setAccounts);
  const setActiveAccount = useAuthStore((s) => s.setActiveAccount);
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [remember, setRemember] = useState(false);
  const [loading, setLoading] = useState(false);
  // An account with two-factor authentication: the server asks for a code or
  // a passkey, and the same login is sent again with it.
  const [factor, setFactor] = useState<SecondFactorMethod | null>(null);
  const [methods, setMethods] = useState<SecondFactorMethod[]>([]);
  const [totpCode, setTotpCode] = useState("");
  const needCode = factor === "totp";
  const effectiveAnimationMode = useUiStore((s: UiState) => s.effectiveAnimationMode);
  const overlayMotionProps = useMemo(() => createFadeSlideVariants(effectiveAnimationMode, "y"), [effectiveAnimationMode]);
  const contentMotionProps = useMemo(() => createScaleFadeVariants(effectiveAnimationMode), [effectiveAnimationMode]);
  const emailInputRef = useRef<HTMLInputElement>(null);

  function handleClose() {
    setEmail("");
    setPassword("");
    setError(null);
    setRemember(false);
    setFactor(null);
    setMethods([]);
    setTotpCode("");
    onClose();
  }

  function loginPayload(): Record<string, unknown> {
    const browserId = getCookie("rav_browser");
    const payload: Record<string, unknown> = { email, password, remember };
    if (browserId) payload.browser_id = browserId;
    return payload;
  }

  async function finish(success: LoginSuccess) {
    const accountsData = await fetchAccounts();
    setAccounts(accountsData.accounts);
    await dropCache(success.account.id);
    setActiveAccount(success.account.id);
    queryClient.clear();
    handleClose();
  }

  /** Confirm with a passkey: `challenge`, or a fresh one from the server. */
  async function runPasskey(challenge?: SecondFactorChallenge) {
    setLoading(true);
    setError(null);
    try {
      let current = challenge;
      if (!current) {
        const fetched = await fetchPasskeyChallenge(loginPayload());
        // Two-step verification was turned off meanwhile: the server signed
        // the account in with the password alone.
        if (fetched.kind === "signedIn") {
          await finish(fetched.success);
          return;
        }
        current = fetched.challenge ?? undefined;
      }
      if (!current) throw new PasskeyNotCompleted();
      const response = await signInWithPasskey(loginPayload(), current);
      if (isMfaRequired(response)) throw new PasskeyNotCompleted();
      await finish(response as LoginSuccess);
    } catch (err) {
      setError(
        err instanceof PasskeyNotCompleted
          ? t("passkeyNotCompleted")
          : err instanceof ApiRequestError && err.code === "INVALID_CREDENTIALS"
            ? t("wrongPasswordOrPasskey")
            : errorMessage(err),
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (factor === "passkey") {
      await runPasskey();
      return;
    }
    setLoading(true);
    setError(null);

    const payload = loginPayload();
    if (needCode) {
      payload.totp_code = totpCode.replace(/\s/g, "");
    }

    try {
      const response = await apiPost<LoginResponse>("/auth/login", payload);
      if (isMfaRequired(response)) {
        const offered = mfaMethods(response).filter((m) => m !== "passkey" || webauthnAvailable());
        setMethods(offered);
        if (offered[0] === "passkey" && response.passkey) {
          setFactor("passkey");
          await runPasskey(response.passkey);
        } else {
          setFactor("totp");
        }
        return;
      }
      await finish(response as LoginSuccess);
    } catch (err) {
      // On the code step a rejection is the password or the code: the server
      // does not say which.
      setError(
        needCode && err instanceof ApiRequestError && err.code === "INVALID_CREDENTIALS"
          ? t("wrongPasswordOrCode")
          : errorMessage(err),
      );
    } finally {
      setLoading(false);
    }
  }

  const other: SecondFactorMethod | undefined = methods.find((m) => m !== factor);

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && handleClose()}>
      <Dialog.Portal forceMount>
        <AnimatePresence>
          {open ? (
            <>
              <Dialog.Overlay asChild>
                <AnimatedDiv
                  key="add-account-overlay"
                  data-testid="add-account-overlay-transition"
                  variants={overlayMotionProps}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm"
                />
              </Dialog.Overlay>
              <Dialog.Content
                asChild
                onOpenAutoFocus={(e) => { e.preventDefault(); emailInputRef.current?.focus(); }}
              >
                <AnimatedDiv
                  data-testid="add-account-content-transition"
                  variants={contentMotionProps}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-background p-6 shadow-2xl max-h-[90vh] overflow-y-auto"
                >
          <Dialog.Title className="text-lg font-semibold mb-1">
            {ta("addAccount")}
          </Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground mb-4">
            {factor === "totp" ? t("enterCode") : factor === "passkey" ? t("confirmWithPasskey") : t("addAccountDescription")}
          </Dialog.Description>
          <Dialog.Close asChild>
            <button
              type="button"
              className="absolute right-4 top-4 rounded-md p-1 text-muted-foreground hover:text-foreground transition-colors"
              aria-label={tc("close")}
            >
              <X className="size-4" />
            </button>
          </Dialog.Close>

          {error && (
            <div className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {factor === "passkey" ? null : needCode ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor="add-totp">{t("verificationCode")}</Label>
                <Input
                  id="add-totp"
                  type="text"
                  inputMode="numeric"
                  placeholder="000 000"
                  maxLength={7}
                  autoComplete="one-time-code"
                  autoFocus
                  disabled={loading}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/[^0-9 ]/g, ""))}
                  className="font-mono tracking-widest text-center text-lg"
                />
              </div>
            ) : (
            <>
            <div className="flex flex-col gap-2">
              <Label htmlFor="add-email">{t("email")}</Label>
              <Input
                ref={emailInputRef}
                id="add-email"
                {...LOGIN_INPUT_PROPS}
                placeholder={t("emailPlaceholder")}
                autoComplete="username"
                required
                disabled={loading}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="add-password">{t("password")}</Label>
              <Input
                id="add-password"
                type="password"
                placeholder={t("passwordPlaceholder")}
                autoComplete="current-password"
                required
                disabled={loading}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <label htmlFor="add-remember" className="flex items-center gap-2 cursor-pointer select-none">
              <input
                id="add-remember"
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                disabled={loading}
                className="size-4 rounded border-muted-foreground/40 accent-primary"
              />
              <span className="text-sm text-muted-foreground">{t("keepSignedIn")}</span>
            </label>
            </>
            )}

            {factor && other && (
              <button
                type="button"
                onClick={() => {
                  setFactor(other);
                  setError(null);
                  if (other === "passkey") void runPasskey();
                }}
                disabled={loading}
                className="self-start text-sm text-primary hover:underline"
              >
                {other === "passkey" ? t("usePasskeyInstead") : t("useAuthenticatorApp")}
              </button>
            )}

            <div className="flex justify-end gap-2 mt-2">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                disabled={loading}
              >
                {tc("cancel")}
              </Button>
              <Button
                type="submit"
                disabled={loading || (needCode && totpCode.replace(/\s/g, "").length !== 6)}
              >
                {loading && <Loader2 className="size-4 animate-spin" />}
                {factor === "passkey"
                  ? loading ? t("waitingForPasskey") : t("usePasskey")
                  : needCode
                    ? loading ? t("verifying") : t("verify")
                    : loading ? t("signingIn") : t("signIn")}
              </Button>
            </div>
          </form>
                </AnimatedDiv>
              </Dialog.Content>
            </>
          ) : null}
        </AnimatePresence>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
