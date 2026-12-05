"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost } from "@/lib/api";
import { useAuthStore } from "@/stores/useAuthStore";

/** An app token as listed (the token itself is only in the create response). */
export interface AppToken {
  id: string;
  name: string;
  scope: string;
  /** Unix seconds. */
  created_at: number;
  last_used_at: number | null;
}

export interface CreatedAppToken extends AppToken {
  /** `rave_<id>_<secret>`: shown once, the server keeps only a hash. */
  token: string;
}

/** Tokens for the user's own programs, such as the Linux badge script (Settings → Security). */
export function useAppTokens() {
  const account = useAuthStore((s) => s.activeAccountId);
  return useQuery({
    queryKey: ["app-tokens", account],
    queryFn: () => apiGet<{ tokens: AppToken[] }>("/tokens").then((r) => r.tokens),
    enabled: !!account,
  });
}

export function useCreateAppToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => apiPost<CreatedAppToken>("/tokens", { name }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["app-tokens"] }),
  });
}

export function useRevokeAppToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`/tokens/${encodeURIComponent(id)}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["app-tokens"] }),
  });
}
