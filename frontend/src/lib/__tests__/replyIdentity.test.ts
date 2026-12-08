import { describe, expect, it } from "vitest";
import type { Identity } from "@/types/identity";
import { fetchedFromValue, replyIdentityId, stripPlus } from "../replyIdentity";

const identity = (id: number, email: string, patch: Partial<Identity> = {}): Identity => ({
  id,
  email,
  display_name: "",
  signature_html: "",
  is_default: false,
  created_at: "",
  updated_at: "",
  account_id: null,
  ...patch,
});

const identities = [
  identity(1, "anna@example.com", { is_default: true }),
  identity(2, "info@example.com"),
  identity(3, "anna@gmail.example", { account_id: 7 }),
  identity(4, "news@gmail.example", { account_id: 7 }),
  identity(5, "anna@work.example", { account_id: 8 }),
];
const accounts = [
  { id: 7, name: "Gmail", username: "anna@gmail.example" },
  { id: 8, name: "Jobb åäö", username: "anna@work.example" },
];
const message = (to: string[], cc: string[] = [], raw_headers = "") => ({
  to_addresses: to.map((address) => ({ address })),
  cc_addresses: cc.map((address) => ({ address })),
  raw_headers,
});

describe("the identity a reply is sent from", () => {
  it("is the address the mail was sent to (To or Cc), in any case", () => {
    expect(replyIdentityId(message(["someone@else.example"], ["INFO@example.com"]), identities, accounts)).toBe(2);
    expect(replyIdentityId(message(["Anna@Gmail.example"]), identities, accounts)).toBe(3);
  });

  it("falls back to an identity on the same domain, the mailbox's own first", () => {
    expect(replyIdentityId(message(["sales@example.com"]), identities, accounts)).toBe(1);
    expect(replyIdentityId(message(["support@work.example"]), identities, accounts)).toBe(5);
    expect(replyIdentityId(message(["x@other.example", "team@gmail.example"]), identities, accounts)).toBe(3);
  });

  it("prefers your own domain over the account that fetched it (forwarded to Gmail, fetched from there)", () => {
    expect(replyIdentityId(message(["sales@example.com"], [], "X-Rave-Fetched-From: Gmail\r\n"), identities, accounts)).toBe(1);
    // A connected account's domain does not win over the fetching account.
    expect(replyIdentityId(message(["boss@work.example"], [], "X-Rave-Fetched-From: Gmail\r\n"), identities, accounts)).toBe(3);
  });

  it("drops a sub-address when nothing matches exactly", () => {
    expect(stripPlus("Anna+News@Example.com")).toBe("anna@example.com");
    expect(replyIdentityId(message(["anna+shop@example.com"]), identities, accounts)).toBe(1);
    // An exact match wins over a stripped one.
    expect(replyIdentityId(message(["anna+x@example.com", "info@example.com"]), identities, accounts)).toBe(2);
  });

  it("is the identity of the account that fetched it, else", () => {
    const fetched = "X-Rave-Fetched-From: Gmail\r\nFrom: list@lists.example\r\n";
    expect(replyIdentityId(message(["list@lists.example"], [], fetched), identities, accounts)).toBe(3);
    // Names are written as ASCII, the rest as "?".
    expect(fetchedFromValue("Jobb åäö")).toBe("Jobb ???");
    const work = "X-Rave-Fetched-From: Jobb ???\r\nFrom: x@y.example\r\n";
    expect(replyIdentityId(message(["undisclosed-recipients:;"], [], work), identities, accounts)).toBe(5);
    // An account whose own address has no identity: its first one.
    const other = [{ id: 7, name: "Gmail", username: "someone@gmail.example" }];
    expect(replyIdentityId(message(["list@lists.example"], [], fetched), identities, other)).toBe(3);
  });

  it("is left to the default (null) when nothing points anywhere", () => {
    expect(replyIdentityId(message(["list@lists.example"]), identities, accounts)).toBeNull();
    expect(replyIdentityId(message(["list@lists.example"], [], "X-Rave-Fetched-From: Removed\r\n"), identities, accounts)).toBeNull();
    expect(replyIdentityId(message(["anna@example.com"]), [], accounts)).toBeNull();
    expect(replyIdentityId(message(["anna@example.com"]), undefined)).toBeNull();
  });
});
