import { afterEach, describe, expect, it, vi } from "vitest";

const { apiPost } = vi.hoisted(() => ({ apiPost: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiPost }));

import { fetchPasskeyChallenge } from "@/lib/secondFactorSignIn";

afterEach(() => apiPost.mockReset());

describe("fetchPasskeyChallenge", () => {
  const payload = { email: "erik@example.com", password: "secret", totp_code: "123456", passkey_assertion: { nonce: "n" } };

  it("sends the login again without a second factor and returns the new challenge", async () => {
    const challenge = { nonce: "fresh", options: { publicKey: {} } };
    apiPost.mockResolvedValueOnce({ mfa_required: true, mfa_type: "passkey", mfa_methods: ["passkey"], passkey: challenge });
    expect(await fetchPasskeyChallenge(payload)).toEqual({ kind: "challenge", challenge });
    expect(apiPost).toHaveBeenCalledWith("/auth/login", { email: "erik@example.com", password: "secret" });
  });

  it("reports a completed sign-in when two-step verification was removed meanwhile", async () => {
    const success = { account: { id: "a1", email: "erik@example.com", imapHost: "imap", smtpHost: "smtp" } };
    apiPost.mockResolvedValueOnce(success);
    expect(await fetchPasskeyChallenge(payload)).toEqual({ kind: "signedIn", success });
  });

  it("has no challenge when the account no longer has a passkey to ask for", async () => {
    apiPost.mockResolvedValueOnce({ mfa_required: true, mfa_type: "totp", mfa_methods: ["totp"] });
    expect(await fetchPasskeyChallenge(payload)).toEqual({ kind: "challenge", challenge: null });
  });
});
