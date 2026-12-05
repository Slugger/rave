"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import { useAuthStore } from "@/stores/useAuthStore";

/** An other account as the server shows it (backend routes/fetch_accounts.rs); never its password. */
export interface FetchAccount {
  id: number;
  name: string;
  host: string;
  port: number;
  security: FetchSecurity;
  username: string;
  /** "password", or "google" / "microsoft" for accounts signed in with OAuth. */
  auth: string;
  fetch_spam: boolean;
  enabled: boolean;
  apply_filters: boolean;
  cleanup_days: number | null;
  backfill_pending: boolean;
  last_ok_at: number | null;
  last_error: string | null;
  last_error_code: string | null;
  last_error_at: number | null;
  last_cleanup_at: number | null;
  last_cleanup_moved: number | null;
  fetched_today: number;
  /** Local folder fetched mail goes into (IMAP name); null: the Inbox. */
  deliver_folder?: string | null;
  /** Left at the source, not delivered here (refused here, or too large), and the latest reason. */
  not_delivered: number;
  last_not_delivered: string | null;
}

export type FetchSecurity = "tls" | "starttls" | "plain";

export interface FetchAccountsResponse {
  accounts: FetchAccount[];
  /** Fetched mail is delivered over LMTP, so the server's filters run. */
  lmtp: boolean;
  /** Unencrypted IMAP is allowed (test servers). */
  allow_plain: boolean;
  /** OAuth sign-in offered for these providers. */
  oauth?: string[];
}

/** What the settings form sends. A missing password keeps the stored one. */
export interface FetchAccountInput {
  name: string;
  host: string;
  port: number;
  security: FetchSecurity;
  username: string;
  password?: string;
  fetch_spam: boolean;
  enabled: boolean;
  apply_filters: boolean;
  cleanup_days: number | null;
  backfill_days: number | null;
  /** Local folder for fetched mail (IMAP name); null or "": the Inbox. */
  deliver_folder?: string | null;
  /** New accounts: also send through the account as its address. */
  send?: boolean;
  /** New accounts: the sender name of the account's identity. */
  sender_name?: string;
}

/** A created account; `send_error` when sending could not be turned on. */
export type CreatedFetchAccount = FetchAccount & { send_error?: { code: string; message: string; detail?: string | null } | null };

export interface FetchTestResult {
  ok: boolean;
  folders: number;
  spam_folder: string | null;
  trash_folder: string | null;
  all_mail: boolean;
}

export interface AutoconfigResult {
  server: { source: "ispdb" | "autoconfig" | "srv" | "provider"; host: string; port: number; security: FetchSecurity; username: string } | null;
  /** The outgoing server, for an identity sending through the account. */
  smtp?: { source: string; host: string; port: number; security: FetchSecurity; username: string } | null;
  provider: "google" | "microsoft" | "icloud" | "yahoo" | null;
  hint: "app_password" | "oauth" | null;
}

export interface FetchReport {
  fetched: number;
  skipped: number;
  rejected: number;
  too_large: number;
}

export interface CleanupPlan {
  trash: string | null;
  folders: string[];
  /** Fetched by Rave and still here. */
  by_ledger: number;
  /** Fetched by Rave and deleted here on purpose. */
  by_deleted?: number;
  by_local: number;
  kept: number;
  /** Of the kept: fetched but never delivered here. */
  not_delivered: number;
  /** Of the kept: delivered, but gone here without being deleted on purpose. */
  missing_here?: number;
  kept_examples: {
    folder: string;
    date: string;
    from: string;
    subject: string;
    reason: "not_here" | "not_delivered" | "different" | "missing_here" | "deleted_elsewhere";
    detail: string | null;
  }[];
  capped: boolean;
  moved: number;
}

const KEY = "fetch-accounts";

export function useFetchAccounts() {
  const account = useAuthStore((s) => s.activeAccountId);
  return useQuery({
    queryKey: [KEY, account],
    queryFn: () => apiGet<FetchAccountsResponse>("/fetch-accounts"),
    enabled: !!account,
    refetchInterval: 60_000,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: [KEY] });
    void qc.invalidateQueries({ queryKey: ["server-status"] });
    // An account's identity and calendar link change with it.
    void qc.invalidateQueries({ queryKey: ["identities"] });
    void qc.invalidateQueries({ queryKey: ["google-calendars"] });
  };
}

export function useAutoconfig() {
  return useMutation({
    mutationFn: (email: string) => apiGet<AutoconfigResult>(`/fetch-accounts/autoconfig?email=${encodeURIComponent(email)}`),
  });
}

export function useTestFetchAccount() {
  return useMutation({
    mutationFn: (input: FetchAccountInput & { id?: number }) =>
      apiPost<FetchTestResult>("/fetch-accounts/test", input as unknown as Record<string, unknown>),
  });
}

export function useSaveFetchAccount() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, input }: { id?: number; input: FetchAccountInput }) =>
      id === undefined
        ? apiPost<CreatedFetchAccount>("/fetch-accounts", input as unknown as Record<string, unknown>)
        : apiPut<CreatedFetchAccount>(`/fetch-accounts/${id}`, input as unknown as Record<string, unknown>),
    onSuccess: invalidate,
  });
}

/** What removing an account does with its identity and its calendar connection. */
export interface RemoveOptions {
  identity: "keep" | "delete";
  calendar: "keep" | "disconnect";
}

export function useDeleteFetchAccount() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, identity = "keep", calendar = "keep" }: { id: number } & Partial<RemoveOptions>) =>
      apiDelete<{ deleted: boolean }>(`/fetch-accounts/${id}?identity=${identity}&calendar=${calendar}`),
    onSuccess: invalidate,
  });
}

/** Send as the account's address through its own server (tried first), or stop. */
export function useSetSend() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, enabled, host, port, security }: { id: number; enabled: boolean; host?: string; port?: number; security?: string }) =>
      apiPut<{ send: boolean }>(`/fetch-accounts/${id}/send`, { enabled, host, port, security }),
    onSuccess: invalidate,
  });
}

export function useFetchNow() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: number) => apiPost<FetchReport>(`/fetch-accounts/${id}/fetch`, {}),
    onSettled: invalidate,
  });
}

export interface OAuthOptions {
  name: string;
  fetch_spam: boolean;
  apply_filters: boolean;
  cleanup_days: number | null;
  backfill_days: number | null;
  /** Fetch mail (off: only send through the account). */
  receive?: boolean;
  deliver_folder?: string | null;
  send?: boolean;
  sender_name?: string;
  /** Google: the calendar too, with the same sign-in. */
  calendar?: boolean;
  /** The address to sign in as. */
  login_hint?: string;
}

/** Start "Sign in with Google / Microsoft": the browser goes to the provider and comes back to Settings. */
export function useOAuthStart() {
  return useMutation({
    mutationFn: ({ provider, options }: { provider: string; options: OAuthOptions }) =>
      apiPost<{ url: string }>(`/fetch-accounts/oauth/${provider}/start`, options as unknown as Record<string, unknown>),
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
  });
}

export function useCleanup() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, days, execute }: { id: number; days: number; execute: boolean }) =>
      apiPost<CleanupPlan>(`/fetch-accounts/${id}/cleanup`, { days, execute }),
    onSettled: invalidate,
  });
}
