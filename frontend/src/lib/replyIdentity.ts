import { extractHeader } from "@/lib/email-utils";
import type { Identity } from "@/types/identity";

/** What choosing the reply identity needs of a message (the message detail). */
export interface ReplySource {
  to_addresses: { address: string }[];
  cc_addresses: { address: string }[];
  /** The header block; fetched mail has `X-Rave-Fetched-From: <account name>` at the top. */
  raw_headers?: string | null;
}

/** A connected account, as far as the reply identity goes. */
export interface ReplyAccount {
  id: number;
  name: string;
  username: string;
}

/**
 * The account name as the backend writes it into `X-Rave-Fetched-From`
 * (backend fetch/deliver.rs `fetched_from_header`): printable ASCII only,
 * anything else as "?", at most 200 characters, trimmed.
 */
export function fetchedFromValue(accountName: string): string {
  return Array.from(accountName)
    .map((c) => (/^[\x21-\x7e ]$/.test(c) ? c : "?"))
    .slice(0, 200)
    .join("")
    .trim();
}

/** `anna+news@example.com` → `anna@example.com` (lower case). */
export function stripPlus(email: string): string {
  const lower = email.trim().toLowerCase();
  const at = lower.lastIndexOf("@");
  if (at < 0) return lower;
  const local = lower.slice(0, at);
  const plus = local.indexOf("+");
  return plus < 0 ? lower : `${local.slice(0, plus)}${lower.slice(at)}`;
}

/**
 * The identity to reply from, the same everywhere (Reply and Reply all in the
 * toolbar, the R shortcut, the phone's reply button):
 *
 * 1. an identity whose address is in To or Cc;
 * 2. the same with sub-addresses dropped (`anna+news@` → `anna@`);
 * 3. one of the mailbox's own identities (your own domains) on the same domain
 *    as an address in To or Cc: mail to `info@example.com` is answered from
 *    `anna@example.com`, also when it came in through a fetched account
 *    (forwarded to Gmail and fetched from there);
 * 4. the identity of the connected account that fetched the message
 *    (`X-Rave-Fetched-From`): the one with the account's own address, else
 *    the account's first;
 * 5. any identity on the same domain as an address in To or Cc;
 * 6. null: the compose window takes the default identity.
 */
export function replyIdentityId(
  message: ReplySource,
  identities: Identity[] | undefined,
  accounts: ReplyAccount[] = [],
): number | null {
  if (!identities || identities.length === 0) return null;
  const recipients = [...message.to_addresses, ...message.cc_addresses].map((a) => a.address.trim().toLowerCase());

  const exact = identities.find((i) => recipients.includes(i.email.trim().toLowerCase()));
  if (exact) return exact.id;

  const stripped = recipients.map(stripPlus);
  const plus = identities.find((i) => stripped.includes(stripPlus(i.email)));
  if (plus) return plus.id;

  const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1).trim().toLowerCase();
  const domains = recipients.filter((r) => r.includes("@")).map(domainOf);
  const sameDomain = (pool: Identity[]) => {
    for (const domain of domains) {
      const hit = pool.find((i) => domainOf(i.email) === domain);
      if (hit) return hit;
    }
    return undefined;
  };
  const ownDomain = sameDomain(identities.filter((i) => i.account_id == null));
  if (ownDomain) return ownDomain.id;

  const fetchedFrom = message.raw_headers ? extractHeader(message.raw_headers, "X-Rave-Fetched-From") : null;
  if (fetchedFrom) {
    const account = accounts.find((a) => fetchedFromValue(a.name) === fetchedFrom);
    if (account) {
      const own = account.username.toLowerCase();
      const ofAccount = identities.filter((i) => i.account_id === account.id);
      const match =
        ofAccount.find((i) => i.email.toLowerCase() === own) ??
        ofAccount[0] ??
        identities.find((i) => i.email.toLowerCase() === own);
      if (match) return match.id;
    }
  }

  return sameDomain(identities)?.id ?? null;
}
