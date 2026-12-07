/**
 * Signing in with a password and a second-factor passkey (POST /auth/login):
 * the first answer is `mfa_required` with a challenge, which the passkey
 * answers; the login is then sent again with that answer. Used by the sign-in
 * page and "Add account".
 */
import { apiPost } from "@/lib/api";
import { answerSecondFactor } from "@/lib/webauthn";
import type { LoginMfaRequired, LoginResponse, LoginSuccess, SecondFactorChallenge, SecondFactorMethod } from "@/types/mfa";

export function isMfaRequired(response: LoginResponse): response is LoginMfaRequired {
  return "mfa_required" in response && response.mfa_required === true;
}

/** The second factors the account offers (older servers name only `mfa_type`). */
export function mfaMethods(response: LoginMfaRequired): SecondFactorMethod[] {
  return response.mfa_methods?.length ? response.mfa_methods : [response.mfa_type];
}

function withoutSecondFactor(payload: Record<string, unknown>): Record<string, unknown> {
  const login = { ...payload };
  delete login.totp_code;
  delete login.passkey_assertion;
  return login;
}

/**
 * What sending the login again without a second factor gave: a fresh
 * challenge (`null` when the account no longer has a passkey to ask for), or,
 * when two-step verification was turned off meanwhile (an administrator's
 * reset), a completed sign-in: the server made a session, which the caller
 * must take as signed in rather than drop.
 */
export type PasskeyChallengeResult =
  | { kind: "challenge"; challenge: SecondFactorChallenge | null }
  | { kind: "signedIn"; success: LoginSuccess };

/** A fresh challenge: the login sent again without a second factor. */
export async function fetchPasskeyChallenge(payload: Record<string, unknown>): Promise<PasskeyChallengeResult> {
  const response = await apiPost<LoginResponse>("/auth/login", withoutSecondFactor(payload));
  if (isMfaRequired(response)) return { kind: "challenge", challenge: response.passkey ?? null };
  return { kind: "signedIn", success: response };
}

/**
 * Answer `challenge` with a passkey and send the login with it. Throws
 * `PasskeyNotCompleted` when the browser or the person cancels (nothing was
 * sent), or the server's error.
 */
export async function signInWithPasskey(
  payload: Record<string, unknown>,
  challenge: SecondFactorChallenge,
  signal?: AbortSignal,
): Promise<LoginResponse> {
  let assertion;
  try {
    assertion = await answerSecondFactor(challenge, signal);
  } catch {
    throw new PasskeyNotCompleted();
  }
  return apiPost<LoginResponse>("/auth/login", { ...withoutSecondFactor(payload), passkey_assertion: assertion });
}

/** The passkey prompt was cancelled or failed in the browser. */
export class PasskeyNotCompleted extends Error {
  constructor() {
    super("The passkey was not used");
    this.name = "PasskeyNotCompleted";
  }
}
