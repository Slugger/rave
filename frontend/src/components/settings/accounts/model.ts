import type { FetchAccount, FetchAccountInput } from "@/hooks/useFetchAccounts";
import type { GoogleAccount } from "@/hooks/useGoogleCalendars";
import type { Identity } from "@/types/identity";

export type Provider = "google" | "microsoft" | "generic";

/**
 * A connected account as Settings → Accounts shows it: one card with its
 * services. Its mail (fetching, and the login sending borrows) is a fetch
 * account; its sender identities and its Google calendar connection are
 * linked to that (identity.account_id, google.fetch_account_id). A Google
 * calendar connection without a mail account is a card of its own.
 */
export interface ConnectedAccount {
  key: string;
  name: string;
  email: string;
  provider: Provider;
  mail: FetchAccount | null;
  identities: Identity[];
  calendar: GoogleAccount | null;
}

export function providerOf(mail: FetchAccount | null, calendar: GoogleAccount | null): Provider {
  if (mail?.auth === "google" || /(^|\.)gmail\.com$|googlemail\.com$/i.test(mail?.host ?? "")) return "google";
  if (mail?.auth === "microsoft" || /office365\.com$|outlook\.com$/i.test(mail?.host ?? "")) return "microsoft";
  if (!mail && calendar) return "google";
  return "generic";
}

/** The cards: one per mail account, then calendar-only Google accounts. */
export function connectedAccounts(
  mail: FetchAccount[],
  identities: Identity[],
  calendars: GoogleAccount[],
): ConnectedAccount[] {
  const out: ConnectedAccount[] = mail.map((m) => {
    const calendar =
      calendars.find((c) => c.fetch_account_id === m.id) ??
      calendars.find((c) => c.fetch_account_id == null && c.email.toLowerCase() === m.username.toLowerCase()) ??
      null;
    return {
      key: `mail-${m.id}`,
      name: m.name,
      email: m.username,
      provider: providerOf(m, calendar),
      mail: m,
      identities: identities.filter((i) => i.account_id === m.id),
      calendar,
    };
  });
  const used = new Set(out.flatMap((a) => (a.calendar ? [a.calendar.id] : [])));
  for (const c of calendars) {
    if (used.has(c.id)) continue;
    out.push({ key: `calendar-${c.id}`, name: c.email, email: c.email, provider: "google", mail: null, identities: [], calendar: c });
  }
  return out;
}

/** Whether an account's identities send through it. */
export function sendsThrough(account: ConnectedAccount): boolean {
  return account.mail != null && account.identities.some((i) => i.smtp?.mode === "account" && i.smtp.account_id === account.mail!.id);
}

/** What the server offers, for every card. */
export interface AccountsContext {
  /** Fetching other accounts is on (FETCH_ACCOUNTS_ENABLED). */
  fetchEnabled: boolean;
  /** Sending through other servers is on. */
  identitySmtp: boolean;
  /** Fetched mail is delivered over LMTP (filters run). */
  lmtp: boolean;
  allowPlain: boolean;
  /** OAuth sign-ins offered: "google", "microsoft". */
  oauth: string[];
  /** Google calendars are set up here. */
  googleConfigured: boolean;
}

/** The form's view of an account, for a save that changes only `patch`. */
export function accountInput(a: FetchAccount, patch: Partial<FetchAccountInput> = {}): FetchAccountInput {
  return {
    name: a.name,
    host: a.host,
    port: a.port,
    security: a.security,
    username: a.username,
    fetch_spam: a.fetch_spam,
    enabled: a.enabled,
    apply_filters: a.apply_filters,
    cleanup_days: a.cleanup_days,
    backfill_days: null,
    deliver_folder: a.deliver_folder ?? null,
    ...patch,
  };
}
