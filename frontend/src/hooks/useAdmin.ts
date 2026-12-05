"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { apiGet, apiPost } from "@/lib/api";
import { ApiRequestError } from "@/lib/apiErrors";
import type { AdminLogEntry, AdminUser, OneTimePassword } from "@/types/admin";

/**
 * The admin routes want the password entered again every ten minutes
 * (401 REAUTH_REQUIRED). `adminCall` then asks for it through the dialog in
 * the Users tab (ReauthDialog) and retries once; calls failing together
 * share one dialog.
 */
interface ReauthState {
  pending: Promise<boolean> | null;
  resolve: ((ok: boolean) => void) | null;
  ask: () => Promise<boolean>;
  finish: (ok: boolean) => void;
}

export const useReauthStore = create<ReauthState>((set, get) => ({
  pending: null,
  resolve: null,
  ask: () => {
    const current = get().pending;
    if (current) return current;
    let resolve: (ok: boolean) => void = () => {};
    const pending = new Promise<boolean>((r) => {
      resolve = r;
    });
    set({ pending, resolve });
    return pending;
  },
  finish: (ok) => {
    get().resolve?.(ok);
    set({ pending: null, resolve: null });
  },
}));

export async function adminCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ApiRequestError && err.code === "REAUTH_REQUIRED" && (await useReauthStore.getState().ask())) {
      return fn();
    }
    throw err;
  }
}

export function reauthenticate(password: string, totpCode?: string) {
  return apiPost<{ status: string }>("/admin/reauth", { password, ...(totpCode ? { totp_code: totpCode } : {}) });
}

const USERS = ["admin", "users"];
const LOG = ["admin", "log"];

export function useAdminUsers() {
  return useQuery({
    queryKey: USERS,
    queryFn: () => adminCall(() => apiGet<{ users: AdminUser[] }>("/admin/users")).then((r) => r.users),
    retry: false,
  });
}

export function useAdminLog(limit = 50) {
  return useQuery({
    queryKey: [...LOG, limit],
    queryFn: () => adminCall(() => apiGet<{ entries: AdminLogEntry[] }>(`/admin/log?limit=${limit}`)).then((r) => r.entries),
    retry: false,
  });
}

/** After a change the list and the log are read again. */
function useAdminMutation<A, T>(fn: (arg: A) => Promise<T>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (arg: A) => adminCall(() => fn(arg)),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
  });
}

const userPath = (login: string, action: string) => `/admin/users/${encodeURIComponent(login)}/${action}`;

export const useAddUser = () => useAdminMutation((login: string) => apiPost<OneTimePassword>("/admin/users", { login }));
export const useResetPassword = () =>
  useAdminMutation((login: string) => apiPost<OneTimePassword>(userPath(login, "reset-password"), {}));
export const useSetUserDisabled = () =>
  useAdminMutation(({ login, disabled }: { login: string; disabled: boolean }) =>
    apiPost<{ status: string }>(userPath(login, disabled ? "disable" : "enable"), {}),
  );
