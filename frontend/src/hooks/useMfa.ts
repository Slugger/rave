"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, apiDelete, apiPut } from "@/lib/api";
import { securityCall } from "@/hooks/useReauth";
import type {
  MfaStatus,
  TotpSetupResponse,
  TotpToggleResponse,
  PasskeyListResponse,
  PasskeyOnlyResponse,
  SecondFactorKeyListResponse,
} from "@/types/mfa";

export function useMfaStatus() {
  return useQuery({
    queryKey: ["mfa", "status"],
    queryFn: () => apiGet<MfaStatus>("/mfa/status"),
  });
}

/*
 * Changing how one signs in (a factor added or removed, passkey-only) asks
 * for the password and the second factor again (`securityCall`: the server
 * answers REAUTH_REQUIRED without a re-authentication in the last ten
 * minutes).
 */

export function useTotpSetup() {
  return useMutation({
    mutationFn: () => securityCall(() => apiPost<TotpSetupResponse>("/mfa/totp/setup", {})),
  });
}

export function useTotpConfirm() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { secret: string; code: string }) =>
      securityCall(() => apiPost<TotpToggleResponse>("/mfa/totp/confirm", data as Record<string, unknown>)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mfa", "status"] });
    },
  });
}

export function useTotpDelete() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => securityCall(() => apiDelete<TotpToggleResponse>("/mfa/totp")),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mfa", "status"] });
    },
  });
}

export function usePasskeyList() {
  return useQuery({
    queryKey: ["mfa", "passkeys"],
    queryFn: () => apiGet<PasskeyListResponse>("/mfa/passkeys"),
  });
}

export function usePasskeyDelete() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => securityCall(() => apiDelete<{ deleted: boolean }>(`/mfa/passkeys/${id}`)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mfa", "passkeys"] });
      queryClient.invalidateQueries({ queryKey: ["mfa", "status"] });
    },
  });
}

export function usePasskeySetOnly() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) =>
      securityCall(() => apiPut<PasskeyOnlyResponse>("/mfa/settings/passkey-only", { enabled })),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mfa", "status"] });
    },
  });
}

/** Passkeys for two-step verification (after the password). */
export function useSecondFactorKeys() {
  return useQuery({
    queryKey: ["mfa", "second-factor"],
    queryFn: () => apiGet<SecondFactorKeyListResponse>("/mfa/second-factor/keys"),
  });
}

export function useSecondFactorKeyDelete() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      securityCall(() => apiDelete<{ deleted: boolean }>(`/mfa/second-factor/keys/${encodeURIComponent(id)}`)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mfa", "second-factor"] });
      queryClient.invalidateQueries({ queryKey: ["mfa", "status"] });
    },
  });
}
