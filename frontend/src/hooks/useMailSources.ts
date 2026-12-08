"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useFetchAccounts, type FetchAccount } from "@/hooks/useFetchAccounts";
import { useServerCapability } from "@/hooks/usePgp";
import { fetchedFromValue } from "@/lib/replyIdentity";
import { accountLabels, providerOf, withAddress, type Provider } from "@/components/settings/accounts/model";

/** A connected account as a message's source shows it. */
export interface MailSourceAccount {
  /** The label the inbox's per-account entries use. */
  label: string;
  /** The label with the account's address, for the tooltip. */
  full: string;
  provider: Provider;
}

/**
 * Which account an inbox message belongs to (`fetched_from`, the name as
 * `X-Rave-Fetched-From` carries it), shared by every row outside React Query
 * like the sender images (hooks/useSenderImage.ts): the setting and the
 * accounts are read once, in PreferencesLoader, and each row only looks its
 * value up here, so rows add no query observers. `shown` is off while the
 * inbox shows its per-account entries (the default) and while the settings
 * load; only configured accounts are in `accounts`, so a value naming none
 * (a removed account, or a header a sender wrote) shows nothing.
 */
export interface MailSourcesState {
  shown: boolean;
  accounts: ReadonlyMap<string, MailSourceAccount>;
}

const EMPTY: MailSourcesState = { shown: false, accounts: new Map() };
let state: MailSourcesState = EMPTY;
const listeners = new Set<() => void>();

/** Replaces the shared state; exported for tests. */
export function setMailSources(next: MailSourcesState): void {
  if (next === state) return;
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const read = () => state;

/** The accounts by the value `fetched_from` holds for them. */
export function mailSourceAccounts(
  accounts: readonly Pick<FetchAccount, "id" | "name" | "username" | "auth" | "host">[],
): Map<string, MailSourceAccount> {
  const labelOf = accountLabels(accounts);
  const map = new Map<string, MailSourceAccount>();
  for (const a of accounts) {
    const key = fetchedFromValue(a.name);
    if (map.has(key)) continue;
    const label = labelOf(a);
    map.set(key, { label, full: withAddress(label, a.username), provider: providerOf(a, null) });
  }
  return map;
}

/**
 * Keeps the shared state up to date: shown only with *Show the inbox by
 * account* switched off, and the accounts only asked for then (and when the
 * server has connected accounts at all). Mounted once, in PreferencesLoader.
 */
export function useMailSourceSettings(): void {
  const { data: prefs } = useDisplayPreferences();
  const shown = prefs?.inbox_by_account === false;
  const fetchEnabled = useServerCapability("fetch_accounts", false);
  const { data } = useFetchAccounts({ enabled: shown && fetchEnabled, poll: false });
  const accounts = shown && fetchEnabled ? data?.accounts : undefined;
  useEffect(() => {
    setMailSources(shown ? { shown, accounts: mailSourceAccounts(accounts ?? []) } : EMPTY);
  }, [shown, accounts]);
}

/** The account an inbox message belongs to, when one is to be shown for it. */
export function useMailSource(fetchedFrom: string | null | undefined): MailSourceAccount | null {
  const current = useSyncExternalStore(subscribe, read, read);
  if (!fetchedFrom || !current.shown) return null;
  return current.accounts.get(fetchedFrom) ?? null;
}
