"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { mailUrlKeepingView } from "@/lib/urlState";
import { applyViewFromHash } from "@/hooks/useUrlSync";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiGet, apiPost, fetchAccounts } from "@/lib/api";
import type { HealthResponse } from "@/types/pgp";
import { useAuthStore } from "@/stores/useAuthStore";
import { useQueryClient } from "@tanstack/react-query";
import { dropCache } from "@/lib/persistCache";
import { ApiRequestError, errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import type {
  LoginResponse,
  LoginSuccess,
  PasskeyAssertionResponse,
  PasskeyLoginBeginResponse,
} from "@/types/mfa";

// ---------------------------------------------------------------------------
// WebAuthn helpers
// ---------------------------------------------------------------------------

function base64urlToBuffer(b64: string): ArrayBuffer {
  const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), "=");
  const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function bufferToBase64url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

// PRF salts arrive base64url-encoded; WebAuthn expects them as binary.
// Without the PRF extension the server cannot decrypt the IMAP password.
function prepareExtensions(
  ext: Record<string, unknown> | undefined,
): AuthenticationExtensionsClientInputs | undefined {
  const prf = ext?.prf as
    | { evalByCredential?: Record<string, { first: string }> }
    | undefined;
  if (!prf?.evalByCredential) return undefined;
  const byCred: Record<string, { first: ArrayBuffer }> = {};
  for (const [credId, values] of Object.entries(prf.evalByCredential)) {
    byCred[credId] = { first: base64urlToBuffer(values.first) };
  }
  return { prf: { evalByCredential: byCred } } as AuthenticationExtensionsClientInputs;
}

function preparePublicKeyOptions(
  opts: PasskeyLoginBeginResponse["options"]["publicKey"],
): PublicKeyCredentialRequestOptions {
  return {
    challenge: base64urlToBuffer(opts.challenge),
    timeout: opts.timeout,
    rpId: opts.rpId,
    allowCredentials: (opts.allowCredentials ?? []).map((c) => ({
      type: c.type as PublicKeyCredentialType,
      id: base64urlToBuffer(c.id),
    })),
    userVerification:
      (opts.userVerification as UserVerificationRequirement) ?? "required",
    extensions: prepareExtensions(opts.extensions),
  };
}

function serializeCredential(cred: PublicKeyCredential): PasskeyAssertionResponse {
  const assertion = cred.response as AuthenticatorAssertionResponse;
  const ext = cred.getClientExtensionResults() as {
    prf?: { results?: { first?: ArrayBuffer } };
  };

  return {
    id: cred.id,
    rawId: bufferToBase64url(cred.rawId),
    type: cred.type,
    response: {
      authenticatorData: bufferToBase64url(assertion.authenticatorData),
      clientDataJSON: bufferToBase64url(assertion.clientDataJSON),
      signature: bufferToBase64url(assertion.signature),
      userHandle: assertion.userHandle
        ? bufferToBase64url(assertion.userHandle)
        : null,
    },
    clientExtensionResults: {
      prf: ext.prf
        ? {
            results: ext.prf.results
              ? {
                  first: ext.prf.results.first
                    ? bufferToBase64url(ext.prf.results.first)
                    : undefined,
                }
              : undefined,
          }
        : undefined,
    },
  };
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp(`(^| )${name}=([^;]+)`));
  return match ? match[2] : null;
}

type LoginStep = "email" | "password" | "totp";

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function Home() {
  const t = useTranslations("auth");
  const td = useTranslations("demo");
  const tc = useTranslations("common");
  const router = useRouter();
  const queryClient = useQueryClient();
  const setAccounts = useAuthStore((s) => s.setAccounts);
  const setActiveAccount = useAuthStore((s) => s.setActiveAccount);

  const [checking, setChecking] = useState(true);
  // The public demo (DEMO_MODE): signing in to the shared account by itself.
  const [demo, setDemo] = useState<"no" | "signing-in" | "failed">("no");
  const [step, setStep] = useState<LoginStep>("email");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [supportsPasskey] = useState(
    () =>
      typeof window !== "undefined" &&
      typeof navigator.credentials !== "undefined" &&
      typeof window.PublicKeyCredential !== "undefined",
  );

  const totpInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const hiddenPasswordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetchAccounts()
      .then(async (data) => {
        if (!cancelled) {
          if (data.accounts.length > 0) {
            applyViewFromHash();
            router.replace(mailUrlKeepingView());
          } else {
            const health = await apiGet<HealthResponse>("/health").catch(() => null);
            if (cancelled) return;
            if (health?.capabilities.includes("demo")) {
              setDemo("signing-in");
              void demoSignIn();
            }
            setChecking(false);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
    // demoSignIn only uses setters and the router: once, on the first check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  useEffect(() => {
    if (step === "totp" && totpInputRef.current) {
      totpInputRef.current.focus();
    }
  }, [step]);

  // The demo: sign in to the shared account without typing (POST /auth/demo).
  // The docs show the demo in two frames at once (phone and desktop), which
  // share this origin's cookies and storage: one signs in at a time (Web
  // Locks), and a frame that finds an account already signed in uses it.
  async function demoSignIn() {
    setDemo("signing-in");
    const signIn = async () => {
      const existing = await fetchAccounts();
      if (existing.accounts.length > 0) return existing.accounts[0].id;
      const browserId = getCookie("rav_browser");
      const success = await apiPost<LoginSuccess>("/auth/demo", browserId ? { browser_id: browserId } : {});
      return success.account.id;
    };
    try {
      const accountId = navigator.locks
        ? await navigator.locks.request("rave-demo-sign-in", signIn)
        : await signIn();
      const accountsData = await fetchAccounts();
      setAccounts(accountsData.accounts);
      await dropCache(accountId);
      setActiveAccount(accountId);
      queryClient.clear();
      applyViewFromHash();
      router.replace(mailUrlKeepingView());
    } catch {
      setDemo("failed");
    }
  }

  // Attempt a passkey ceremony for the given email.
  // Silently transitions to the password step on any failure.
  async function attemptPasskey(emailValue: string) {
    if (!supportsPasskey) {
      setStep("password");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const begin = await apiPost<PasskeyLoginBeginResponse>(
        "/auth/mfa/passkey/login/begin",
        { email: emailValue },
      );

      const abort = new AbortController();
      abortRef.current = abort;

      let cred: PublicKeyCredential;
      try {
        cred = (await navigator.credentials.get({
          publicKey: preparePublicKeyOptions(begin.options.publicKey),
          signal: abort.signal,
        })) as PublicKeyCredential;
      } catch {
        setStep("password");
        setLoading(false);
        return;
      }

      if (!cred) {
        setStep("password");
        setLoading(false);
        return;
      }

      const browserId = getCookie("rav_browser");
      const serialized = serializeCredential(cred);

      const response = await apiPost<LoginSuccess>(
        "/auth/mfa/passkey/login/complete",
        {
          nonce: begin.nonce,
          credential: serialized as unknown as Record<string, unknown>,
          remember,
          ...(browserId ? { browser_id: browserId } : {}),
        },
      );

      const accountsData = await fetchAccounts();
      setAccounts(accountsData.accounts);
      await dropCache(response.account.id);
      setActiveAccount(response.account.id);
      queryClient.clear();
      applyViewFromHash();
      router.push(mailUrlKeepingView());
    } catch (err) {
      // A passkey tied to an old password says so; other failures (no passkey
      // for this address, ...) just go on to the password.
      if (err instanceof ApiRequestError && err.code === "PASSKEY_CREDENTIAL_STALE") setError(err.message);
      setStep("password");
      setLoading(false);
    } finally {
      abortRef.current = null;
    }
  }

  async function handleEmailContinue(e: FormEvent) {
    e.preventDefault();
    // Capture autofilled password into state so the password step is pre-filled
    // if the passkey attempt fails or is cancelled. Always try passkey first.
    const autofilled = hiddenPasswordRef.current?.value ?? "";
    if (autofilled) setPassword(autofilled);
    await attemptPasskey(email);
  }

  async function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const browserId = getCookie("rav_browser");
    const payload: Record<string, unknown> = { email, password, remember };
    if (browserId) payload.browser_id = browserId;
    if (totpCode.trim()) payload.totp_code = totpCode.replace(/\s/g, "");

    try {
      const response = await apiPost<LoginResponse>("/auth/login", payload);

      if ("mfa_required" in response && response.mfa_required) {
        setStep("totp");
        setLoading(false);
        return;
      }

      const success = response as LoginSuccess;
      const accountsData = await fetchAccounts();
      setAccounts(accountsData.accounts);
      await dropCache(success.account.id);
      setActiveAccount(success.account.id);
      queryClient.clear();
      applyViewFromHash();
      router.push(mailUrlKeepingView());
    } catch (err) {
      // On the code step a rejection is the password or the code: the server
      // does not say which.
      setError(
        step === "totp" && err instanceof ApiRequestError && err.code === "INVALID_CREDENTIALS"
          ? t("wrongPasswordOrCode")
          : errorMessage(err),
      );
      setLoading(false);
    }
  }

  if (demo !== "no" && !checking) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-4 text-center">
        {demo === "signing-in" ? (
          <>
            <div className="size-8 animate-spin rounded-full border-4 border-muted border-t-primary" />
            <p className="text-sm text-muted-foreground">{td("signingIn")}</p>
          </>
        ) : (
          <>
            <p className="text-sm text-foreground">{td("signInFailed")}</p>
            <Button onClick={() => void demoSignIn()}>{td("retry")}</Button>
          </>
        )}
      </div>
    );
  }

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="size-8 animate-spin rounded-full border-4 border-muted border-t-primary" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm">
        {/* Branding */}
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            Rave
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("tagline")}
          </p>
        </div>

        <Card className="rounded-lg">
          <CardHeader>
            <CardTitle className="text-lg">
              {step === "totp" ? t("twoFactorTitle") : t("welcome")}
            </CardTitle>
            <CardDescription>
              {step === "email" && t("enterEmail")}
              {step === "totp" && t("enterCode")}
              {step === "password" && (
                <>
                  {t.rich("signingInAs", {
                    email,
                    b: (chunks) => <span className="font-medium text-foreground">{chunks}</span>,
                  })}
                  {" - "}
                  <button
                    type="button"
                    onClick={() => { setStep("email"); setPassword(""); setError(null); }}
                    className="text-primary hover:underline"
                  >
                    {tc("change")}
                  </button>
                </>
              )}
            </CardDescription>
          </CardHeader>

          <CardContent>
            {error && (
              <div className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive wrap-anywhere">
                {error}
              </div>
            )}

            {/* ---- Email step ---- */}
            {step === "email" && (
              <form onSubmit={handleEmailContinue} className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="email">{t("email")}</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder={t("emailPlaceholder")}
                    autoComplete="email"
                    required
                    disabled={loading}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>

                {/* Zero-height container keeps the password field in the DOM with real dimensions
                    so password managers detect the email+password pair and offer autofill. */}
                <div className="h-0 overflow-hidden" aria-hidden="true">
                  <input
                    ref={hiddenPasswordRef}
                    type="password"
                    autoComplete="current-password"
                    tabIndex={-1}
                  />
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  size="lg"
                  disabled={loading}
                >
                  {loading ? t("checking") : tc("continue")}
                </Button>

              </form>
            )}

            {/* ---- Password step ---- */}
            {step === "password" && (
              <form
                onSubmit={handlePasswordSubmit}
                className="flex flex-col gap-4"
              >
                <div className="flex flex-col gap-2">
                  <Label htmlFor="password">{t("password")}</Label>
                  <Input
                    id="password"
                    type="password"
                    placeholder={t("passwordPlaceholder")}
                    autoComplete="current-password"
                    required
                    disabled={loading}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>

                <label
                  htmlFor="remember"
                  className="flex items-center gap-2 cursor-pointer select-none"
                >
                  <input
                    id="remember"
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                    disabled={loading}
                    className="size-4 rounded border-muted-foreground/40 accent-primary"
                  />
                  <span className="text-sm text-muted-foreground">
                    {t("keepSignedIn")}
                  </span>
                </label>

                <Button
                  type="submit"
                  className="w-full"
                  size="lg"
                  disabled={loading}
                >
                  {loading ? t("signingIn") : t("signIn")}
                </Button>

              </form>
            )}

            {/* ---- TOTP step ---- */}
            {step === "totp" && (
              <form
                onSubmit={handlePasswordSubmit}
                className="flex flex-col gap-4"
              >
                <div className="flex flex-col gap-2">
                  <Label htmlFor="totp_code">{t("verificationCode")}</Label>
                  <Input
                    ref={totpInputRef}
                    id="totp_code"
                    type="text"
                    inputMode="numeric"
                    placeholder="000 000"
                    maxLength={7}
                    autoComplete="one-time-code"
                    disabled={loading}
                    value={totpCode}
                    onChange={(e) =>
                      setTotpCode(e.target.value.replace(/[^0-9 ]/g, ""))
                    }
                    className="font-mono tracking-widest text-center text-lg"
                  />
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  size="lg"
                  disabled={
                    loading || totpCode.replace(/\s/g, "").length !== 6
                  }
                >
                  {loading ? t("verifying") : t("verify")}
                </Button>

                <button
                  type="button"
                  onClick={() => {
                    setStep("email");
                    setPassword("");
                    setTotpCode("");
                    setError(null);
                  }}
                  className="text-sm text-muted-foreground hover:text-foreground text-center transition-colors"
                >
                  {t("useDifferentAccount")}
                </button>
              </form>
            )}
          </CardContent>
        </Card>

        <p className="mt-6 text-center text-xs text-muted-foreground">
          {t("footer")}
        </p>
      </div>
    </div>
  );
}
