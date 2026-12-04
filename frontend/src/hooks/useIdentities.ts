"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, apiPut, apiDelete } from "@/lib/api";
import type {
  Identity,
  CreateIdentityRequest,
  UpdateIdentityRequest,
  IdentitySmtp,
  IdentitySmtpInput,
} from "@/types/identity";

export function useIdentities() {
  return useQuery({
    queryKey: ["identities"],
    queryFn: async () => {
      const res = await apiGet<{ identities: Identity[] }>("/identities");
      return res.identities;
    },
  });
}

export function useCreateIdentity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateIdentityRequest) =>
      apiPost<Identity>("/identities", data as unknown as Record<string, unknown>),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["identities"] });
    },
  });
}

export function useUpdateIdentity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: UpdateIdentityRequest }) =>
      apiPut<Identity>(`/identities/${id}`, data as unknown as Record<string, unknown>),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["identities"] });
    },
  });
}

export function useDeleteIdentity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      apiDelete<{ status: string }>(`/identities/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["identities"] });
    },
  });
}

/** Save how an identity sends (the server tries the login first). */
export function useSaveIdentitySmtp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: number; input: IdentitySmtpInput }) =>
      apiPut<{ smtp: IdentitySmtp | null }>(`/identities/${id}/smtp`, input as unknown as Record<string, unknown>),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["identities"] });
    },
  });
}

/** SMTP AUTH with the form's settings; with `send`, also a test message to yourself. */
export function useTestIdentitySmtp() {
  return useMutation({
    mutationFn: (body: IdentitySmtpInput & { identity_id: number; send: boolean }) =>
      apiPost<{ ok: boolean; sent_to: string | null }>("/identities/smtp/test", body as unknown as Record<string, unknown>),
  });
}
