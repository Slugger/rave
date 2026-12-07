import { describe, expect, it } from "vitest";
import { suggestedName } from "../AddAccountForm";
import { accountLabels, accountShortName, connectedAccounts, nameTaken, withAddress } from "../model";

describe("accountShortName", () => {
  it("uses the name the user gave", () => {
    expect(accountShortName({ name: "Work", username: "anna@work.example" })).toBe("Work");
  });
  it("keeps an address given as the name (#5)", () => {
    expect(accountShortName({ name: "anna@gmail.com", username: "anna@gmail.com" })).toBe("anna@gmail.com");
  });
  it("names Gmail and Outlook, else the domain, when there is no name", () => {
    expect(accountShortName({ name: "", username: "anna@gmail.com" })).toBe("Gmail");
    expect(accountShortName({ name: " ", username: "anna@outlook.com" })).toBe("Outlook");
    expect(accountShortName({ name: "", username: "anna@company.example" })).toBe("company.example");
  });
});

describe("accountLabels (#5)", () => {
  const labels = (accounts: { name: string; username: string }[]) => accounts.map(accountLabels(accounts));

  it("gives two Gmail accounts their addresses, not Gmail twice", () => {
    expect(labels([
      { name: "Gmail", username: "anna@gmail.com" },
      { name: "Gmail", username: "anna.work@gmail.com" },
    ])).toEqual(["anna@gmail.com", "anna.work@gmail.com"]);
    expect(labels([
      { name: "", username: "anna@gmail.com" },
      { name: "", username: "anna.work@gmail.com" },
    ])).toEqual(["anna@gmail.com", "anna.work@gmail.com"]);
  });

  it("keeps the addresses the user gave as names", () => {
    expect(labels([
      { name: "anna@gmail.com", username: "anna@gmail.com" },
      { name: "anna.work@gmail.com", username: "anna.work@gmail.com" },
    ])).toEqual(["anna@gmail.com", "anna.work@gmail.com"]);
    expect(labels([{ name: "anna@gmail.com", username: "anna@gmail.com" }])).toEqual(["anna@gmail.com"]);
  });

  it("a custom name wins; a unique short name stays short", () => {
    expect(labels([
      { name: "Private", username: "anna@gmail.com" },
      { name: "Gmail", username: "anna.work@gmail.com" },
      { name: "", username: "anna@outlook.com" },
    ])).toEqual(["Private", "Gmail", "Outlook"]);
  });

  it("compares names without case", () => {
    expect(labels([
      { name: "Work", username: "a@one.example" },
      { name: "work", username: "a@two.example" },
    ])).toEqual(["a@one.example", "a@two.example"]);
  });

  it("names the account cards alike", () => {
    const base = { host: "imap.gmail.com", port: 993, security: "tls", auth: "google", fetch_spam: false, enabled: true, apply_filters: true } as const;
    const mail = [
      { ...base, id: 1, name: "Gmail", username: "anna@gmail.com" },
      { ...base, id: 2, name: "Gmail", username: "anna.work@gmail.com" },
    ] as unknown as Parameters<typeof connectedAccounts>[0];
    expect(connectedAccounts(mail, [], []).map((a) => a.name)).toEqual(["anna@gmail.com", "anna.work@gmail.com"]);
  });
});

describe("names", () => {
  const gmail = [{ name: "Gmail", username: "anna@gmail.com" }];
  it("are taken when another account goes by them or has them as its address", () => {
    expect(nameTaken("gmail", gmail)).toBe(true);
    expect(nameTaken("anna@gmail.com", gmail)).toBe(true);
    expect(nameTaken("Private", gmail)).toBe(false);
    expect(nameTaken("  ", gmail)).toBe(false);
  });
  it("suggests the provider for the first account, the address for the next", () => {
    expect(suggestedName("anna@gmail.com", "google")).toBe("Gmail");
    expect(suggestedName("anna.work@gmail.com", "google", gmail)).toBe("anna.work@gmail.com");
    expect(suggestedName("anna@work.example", null, gmail)).toBe("Work");
  });
  it("show the address beside a name", () => {
    expect(withAddress("Work", "anna@work.example")).toBe("Work (anna@work.example)");
    expect(withAddress("anna@work.example", "anna@work.example")).toBe("anna@work.example");
  });
});
