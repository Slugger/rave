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

export function providerOf(mail: Pick<FetchAccount, "auth" | "host"> | null, calendar: GoogleAccount | null): Provider {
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

/** The addresses (its own or any other) that send through an account. */
export function routedThrough(account: ConnectedAccount, identities: Identity[]): Identity[] {
  const id = account.mail?.id;
  if (id == null) return [];
  return identities.filter((i) => i.smtp?.mode === "account" && i.smtp.account_id === id);
}

/** Whether any address sends through the account (its Send switch). */
export function sendsThrough(account: ConnectedAccount, identities: Identity[]): boolean {
  return routedThrough(account, identities).length > 0;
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
  /** This server has a default outgoing server (SMTP_HOST, capability smtp_default). */
  smtpDefault: boolean;
  /** Every address, for what routes through an account. */
  identities: Identity[];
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

/** Names of well-known outgoing (SMTP) services, by host. */
const SMTP_PROVIDERS: [RegExp, string][] = [
  [/(^|\.)mailgun\.org$/i, "Mailgun"],
  [/(^|\.)sendgrid\.net$/i, "SendGrid"],
  [/^email-smtp\.[a-z0-9-]+\.amazonaws\.com$/i, "Amazon SES"],
];

/** An outgoing server's name: the service's for the known ones, else the host. */
export function smtpServerName(host: string): string {
  const h = host.trim().toLowerCase();
  return SMTP_PROVIDERS.find(([re]) => re.test(h))?.[1] ?? h;
}

/**
 * An outgoing server as the Accounts page shows it: made from the addresses
 * that send through a custom SMTP server, one per (host, login). It has no
 * storage of its own (each address keeps its own login and password).
 */
export interface OutgoingServer {
  key: string;
  name: string;
  host: string;
  username: string;
  identities: Identity[];
}

export function outgoingServers(identities: Identity[]): OutgoingServer[] {
  const out = new Map<string, OutgoingServer>();
  for (const i of identities) {
    if (i.smtp?.mode !== "custom") continue;
    const host = i.smtp.host.trim().toLowerCase();
    const username = i.smtp.username.trim();
    const key = `smtp-${host}-${username.toLowerCase()}`;
    const server = out.get(key) ?? { key, name: smtpServerName(host), host, username, identities: [] };
    server.identities.push(i);
    out.set(key, server);
  }
  return [...out.values()];
}

/** The card an address lives under: its connected account, else the mailbox. */
export const MAILBOX_KEY = "mailbox";

export function ownerKey(identity: Identity, accounts: ConnectedAccount[]): string {
  const owner = identity.account_id != null ? accounts.find((a) => a.mail?.id === identity.account_id) : undefined;
  return owner?.key ?? MAILBOX_KEY;
}

/** How an address sends. */
export type Route =
  | { kind: "default" }
  /** No route and no default server here. */
  | { kind: "none" }
  | { kind: "account"; accountId: number | null; name: string }
  | { kind: "custom"; host: string; username: string; name: string };

/**
 * A short name for a connected account in tables and chips: the name the user
 * gave it, else "Gmail" / "Outlook" for those providers, else the address's
 * domain (a Google Workspace account shows as "example.com").
 */
export function accountShortName(a: { name: string; username: string; auth?: string; host?: string }): string {
  const name = a.name.trim();
  if (name && name.toLowerCase() !== a.username.toLowerCase()) return name;
  const domain = (a.username.split("@")[1] ?? "").toLowerCase();
  if (/^(gmail|googlemail)\.com$/.test(domain)) return "Gmail";
  if (/^(outlook|hotmail|live|msn)\.[a-z.]+$/.test(domain)) return "Outlook";
  return domain || name || a.username;
}

export function routeOf(identity: Identity, mail: FetchAccount[], smtpDefault: boolean): Route {
  const s = identity.smtp;
  if (!s) return smtpDefault ? { kind: "default" } : { kind: "none" };
  if (s.mode === "account") {
    const account = mail.find((a) => a.id === s.account_id);
    // Sending through an account that is gone fails: as good as no route.
    if (!account) return { kind: "none" };
    return { kind: "account", accountId: account.id, name: accountShortName(account) };
  }
  return { kind: "custom", host: s.host, username: s.username, name: smtpServerName(s.host) };
}

/** Whether a route goes out through this connected account. */
export function routesThrough(route: Route, accountId: number): boolean {
  return route.kind === "account" && route.accountId === accountId;
}

/** The first words of a signature (plain text), or null when there is none. */
export function signaturePreview(html: string | null | undefined, words = 6): string | null {
  if (!html) return null;
  const text = html
    .replace(/<(br|\/p|\/div|\/li)[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .split(/\s+/)
    .filter(Boolean);
  if (text.length === 0) return null;
  return text.length > words ? `${text.slice(0, words).join(" ")}…` : text.join(" ");
}
