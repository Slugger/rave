import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { useAuthStore } from "@/stores/useAuthStore";
import type { FetchAccount } from "@/hooks/useFetchAccounts";
import type { GoogleAccount } from "@/hooks/useGoogleCalendars";
import type { Identity } from "@/types/identity";
import { ConnectedAccountsSettings } from "../accounts/ConnectedAccountsSettings";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiGet: api.get, apiPost: api.post, apiPut: api.put, apiDelete: api.del }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const now = Math.floor(Date.now() / 1000);
const gmail: FetchAccount = {
  id: 1,
  name: "Gmail",
  host: "imap.gmail.com",
  port: 993,
  security: "tls",
  username: "anna@gmail.com",
  auth: "google",
  fetch_spam: true,
  enabled: true,
  apply_filters: false,
  cleanup_days: 7,
  backfill_pending: false,
  last_ok_at: now - 60,
  last_error: null,
  last_error_code: null,
  last_error_at: null,
  last_cleanup_at: null,
  last_cleanup_moved: null,
  fetched_today: 3,
  not_delivered: 0,
  last_not_delivered: null,
  deliver_folder: null,
};
const work: FetchAccount = {
  ...gmail,
  id: 2,
  name: "Work",
  host: "imap.work.example",
  username: "anna@work.example",
  auth: "password",
  cleanup_days: null,
  deliver_folder: "Work",
  fetched_today: 0,
};
const gmailIdentity: Identity = {
  id: 10,
  display_name: "Anna",
  email: "anna@gmail.com",
  signature_html: "<p>/Anna</p>",
  is_default: false,
  created_at: "",
  updated_at: "",
  account_id: 1,
  reply_to: "",
  smtp: { mode: "account", account_id: 1, host: "smtp.gmail.com", port: 465, security: "tls", username: "", has_password: false },
};
const ownIdentity: Identity = { ...gmailIdentity, id: 11, email: "anna@here.example", account_id: null, smtp: null, is_default: true };
const gmailCalendar: GoogleAccount = {
  id: 5,
  email: "anna@gmail.com",
  fetch_account_id: 1,
  calendars: [{ calendar_id: "primary", summary: "Anna", color: "#3366ff", access_role: "owner", primary: true, selected: true }],
};
const workCalendar: GoogleAccount = { id: 6, email: "anna@corp.example", fetch_account_id: null, calendars: [] };

let accounts: FetchAccount[] = [];
let identities: Identity[] = [];
let calendars: GoogleAccount[] = [];
let oauth: string[] = [];

function renderIt(locale: "en" | "sv" = "en") {
  return renderWithIntl(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ConnectedAccountsSettings />
    </QueryClientProvider>,
    { locale },
  );
}

const card = (name: string) => screen.findByRole("article", { name });

describe("Connected accounts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ activeAccountId: "acc-1" });
    accounts = [gmail, work];
    identities = [gmailIdentity, ownIdentity];
    calendars = [gmailCalendar, workCalendar];
    oauth = [];
    window.history.replaceState(null, "", "/mail#/settings/connected");
    api.get.mockImplementation(async (path: string) => {
      if (path === "/health") return { status: "ok", capabilities: ["fetch_accounts", "identity_smtp"] };
      if (path === "/fetch-accounts") return { accounts, lmtp: true, allow_plain: false, oauth };
      if (path === "/identities") return { identities };
      if (path === "/calendar/google") return { configured: true, accounts: calendars };
      if (path.startsWith("/fetch-accounts/autoconfig")) {
        const email = decodeURIComponent(path.split("email=")[1]);
        if (email.endsWith("@gmail.com")) {
          return {
            server: { source: "ispdb", host: "imap.gmail.com", port: 993, security: "tls", username: email },
            smtp: { source: "ispdb", host: "smtp.gmail.com", port: 465, security: "tls", username: email },
            provider: "google",
            hint: "app_password",
          };
        }
        return {
          server: { source: "autoconfig", host: "imap.work.example", port: 993, security: "tls", username: email },
          smtp: { source: "autoconfig", host: "smtp.work.example", port: 465, security: "tls", username: email },
          provider: null,
          hint: null,
        };
      }
      throw new Error(`unexpected GET ${path}`);
    });
  });

  it("shows each account as a card with its services and status", async () => {
    renderIt();
    const g = await card("Gmail");
    expect(within(g).getByText("Receive · Send · Calendar")).toBeDefined();
    expect(within(g).getByTestId("account-status").textContent).toMatch(/3 messages today/);
    expect(g.querySelector('[data-provider="google"]')).not.toBeNull();
    // Its identity, not the mailbox's own address.
    expect(within(g).getByText("Anna <anna@gmail.com>")).toBeDefined();
    expect(within(g).queryByText(/anna@here.example/)).toBeNull();
    // Its Google calendar, linked to the same account.
    expect(within(g).getByRole("switch", { name: "Calendar" }).getAttribute("aria-checked")).toBe("true");
    expect(within(g).getByText("Anna")).toBeDefined();

    const d = await card("Work");
    expect(d.querySelector('[data-provider="generic"]')).not.toBeNull();
    expect(within(d).getByRole("switch", { name: "Send" }).getAttribute("aria-checked")).toBe("false");
    expect(within(d).getByText(/CalDAV\) are coming later/)).toBeDefined();
    // Filters off: the chosen folder applies.
    expect(within(d).getByTestId("delivery-hint").textContent).toMatch(/straight into this folder/);
    // A calendar-only Google account is a card of its own.
    const w = await card("anna@corp.example");
    expect(within(w).getByRole("switch", { name: "Receive" }).getAttribute("aria-checked")).toBe("false");
  });

  it("switches receiving and sending, and sends through the account's own server", async () => {
    api.put.mockResolvedValue({});
    renderIt();
    const d = await card("Work");
    fireEvent.click(within(d).getByRole("switch", { name: "Send" }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith("/fetch-accounts/2/send", { enabled: true, host: "smtp.work.example", port: 465, security: "tls" }),
    );
    fireEvent.click(within(d).getByRole("switch", { name: "Receive" }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/fetch-accounts/2", expect.objectContaining({ enabled: false, deliver_folder: "Work" })));
    const g = await card("Gmail");
    fireEvent.click(within(g).getByRole("switch", { name: "Send" }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/fetch-accounts/1/send", { enabled: false }));
  });

  it("adds mail to a calendar-only account with the chosen options, by Google or an app password", async () => {
    api.post.mockImplementation(async (path: string) => {
      if (path === "/fetch-accounts/oauth/google/start") return new Promise(() => {});
      if (path === "/fetch-accounts") return { ...gmail, id: 7, username: "anna@corp.example", send_error: null };
      throw new Error(`unexpected POST ${path}`);
    });
    oauth = ["google"];
    renderIt();
    const w = await card("anna@corp.example");
    // The switch opens the choices; nothing is connected yet.
    fireEvent.click(within(w).getByRole("switch", { name: "Receive" }));
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.click(within(w).getByRole("button", { name: "Use an app password instead" }));
    fireEvent.change(within(w).getByLabelText("Password or app password"), { target: { value: "app-pass" } });
    fireEvent.click(within(w).getByRole("button", { name: "Connect mail" }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        "/fetch-accounts",
        expect.objectContaining({ host: "imap.gmail.com", username: "anna@corp.example", password: "app-pass", fetch_spam: true, backfill_days: 2 }),
      ),
    );
    // Connected: the panel closes. Opened again, Google is the first choice.
    await waitFor(() => expect(within(w).queryByTestId("add-mail-panel")).toBeNull());
    fireEvent.click(within(w).getByRole("switch", { name: "Receive" }));
    fireEvent.click(within(w).getByRole("button", { name: "Sign in with Google" }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        "/fetch-accounts/oauth/google/start",
        expect.objectContaining({ fetch_spam: true, backfill_days: 2, login_hint: "anna@corp.example", calendar: true }),
      ),
    );

  });

  it("tells when the filters decide over the chosen folder", async () => {
    accounts = [{ ...work, apply_filters: true }];
    renderIt();
    const d = await card("Work");
    expect(within(d).getByTestId("delivery-hint").textContent).toMatch(/Your filters \(Sieve\) decide/);
  });

  it("adds an account: address, services, one sign-in", async () => {
    api.post.mockImplementation(async (path: string) => {
      if (path === "/fetch-accounts") return { ...work, id: 3, send_error: null };
      throw new Error(`unexpected POST ${path}`);
    });
    accounts = [];
    calendars = [];
    renderIt();
    fireEvent.click(await screen.findByRole("button", { name: /Add account/ }));
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "anna@work.example" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByText(/found at the provider/);
    expect((screen.getByLabelText("Account name") as HTMLInputElement).value).toBe("Work");
    expect((screen.getByLabelText("IMAP server") as HTMLInputElement).value).toBe("imap.work.example");
    // Calendar and contacts are for later with this provider.
    expect(screen.getByRole("checkbox", { name: /Calendar/ }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByLabelText("Your name as sender"), { target: { value: "Anna A" } });
    fireEvent.change(screen.getByLabelText("Deliver to folder"), { target: { value: "\u0000new" } });
    fireEvent.change(screen.getByLabelText("Folder name"), { target: { value: "Work" } });
    fireEvent.blur(screen.getByLabelText("Folder name"));
    fireEvent.change(screen.getByLabelText("Password or app password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: /^Add account$/ }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/fetch-accounts", expect.anything()));
    expect(api.post.mock.calls[0][1]).toMatchObject({
      name: "Work",
      host: "imap.work.example",
      username: "anna@work.example",
      password: "secret",
      enabled: true,
      send: true,
      sender_name: "Anna A",
      deliver_folder: "Work",
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it("signs in with Google once for mail and calendar", async () => {
    oauth = ["google"];
    accounts = [];
    calendars = [];
    api.post.mockResolvedValue({ url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" });
    const assign = vi.fn();
    const loc = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...loc, search: "", set href(v: string) { assign(v); } } });
    try {
      renderIt();
      fireEvent.click(await screen.findByRole("button", { name: /Add account/ }));
      fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "anna@gmail.com" } });
      fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
      await screen.findByText(/One sign-in gives Rave access to both/);
      expect(screen.queryByLabelText("Password or app password")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /Sign in with Google/ }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?x=1"));
      expect(api.post).toHaveBeenCalledWith(
        "/fetch-accounts/oauth/google/start",
        expect.objectContaining({ name: "Gmail", receive: true, send: true, calendar: true, login_hint: "anna@gmail.com" }),
      );
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: loc });
    }
  });

  it("asks what to do with the identity and calendar when removing, keeping mail", async () => {
    api.del.mockResolvedValue({ deleted: true });
    renderIt();
    const g = await card("Gmail");
    fireEvent.click(within(g).getByRole("button", { name: "Remove Gmail" }));
    const panel = within(g).getByTestId("remove-panel");
    expect(panel.textContent).toMatch(/Mail already fetched stays in your mailbox/);
    fireEvent.click(within(panel).getByLabelText("Delete it"));
    fireEvent.click(within(panel).getByLabelText("Disconnect the calendar too"));
    fireEvent.click(within(panel).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.del).toHaveBeenCalledWith("/fetch-accounts/1?identity=delete&calendar=disconnect"));
  });

  it("previews a cleanup at the source", async () => {
    api.post.mockResolvedValue({ trash: "[Gmail]/Trash", folders: [], by_ledger: 120, by_local: 30, kept: 0, not_delivered: 0, kept_examples: [], capped: false, moved: 0 });
    renderIt();
    const g = await card("Gmail");
    fireEvent.click(within(g).getByRole("button", { name: "Preview cleanup" }));
    const plan = await within(g).findByTestId("cleanup-plan");
    expect(api.post).toHaveBeenCalledWith("/fetch-accounts/1/cleanup", { days: 7, execute: false });
    expect(plan.textContent).toContain("150 messages older than 7 days would move to [Gmail]/Trash.");
  });

  it("says which fetched mail stays because its copy here is missing", async () => {
    api.post.mockResolvedValue({
      trash: "[Gmail]/Trash",
      folders: [],
      by_ledger: 5,
      by_deleted: 2,
      by_local: 1,
      kept: 2,
      not_delivered: 0,
      missing_here: 2,
      kept_examples: [
        { folder: "[Gmail]/All Mail", date: "", from: "a@x", subject: "Gone", reason: "missing_here", detail: null },
        { folder: "[Gmail]/All Mail", date: "", from: "b@x", subject: "Elsewhere", reason: "deleted_elsewhere", detail: null },
      ],
      capped: false,
      moved: 0,
    });
    renderIt();
    const g = await card("Gmail");
    fireEvent.click(within(g).getByRole("button", { name: "Preview cleanup" }));
    const plan = await within(g).findByTestId("cleanup-plan");
    expect(plan.textContent).toContain("8 messages older than 7 days would move to [Gmail]/Trash.");
    expect(plan.textContent).toContain("Fetched by Rave and deleted here: 2.");
    expect(plan.textContent).toContain("2 of them were fetched but are no longer here and were not deleted here, so they stay.");
    expect(plan.textContent).toContain("Gone — a@x ([Gmail]/All Mail): fetched, but missing here");
    expect(plan.textContent).toContain("fetched, then deleted by another mail program (not from the Trash)");
  });

  it("says how a sign-in went when the provider sends the browser back", async () => {
    window.history.replaceState(null, "", "/mail?fetch_oauth=imap#/settings/connected");
    renderIt();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/refused IMAP access/)));
    expect(window.location.search).toBe("");
    window.history.replaceState(null, "", "/mail?google=connected#/settings/connected");
    renderIt();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/Google account connected/)));
  });

  it("speaks Swedish", async () => {
    renderIt("sv");
    const g = await card("Gmail");
    expect(within(g).getByText("Ta emot · Skicka · Kalender")).toBeDefined();
    expect(within(g).getByText(/3 meddelanden i dag/)).toBeDefined();
    expect(within(g).getByText("Avsändaridentitet")).toBeDefined();
    expect(within(g).getByText("Kommer senare")).toBeDefined();
    const d = await card("Work");
    expect(within(d).getByText(/Hämtad e-post läggs direkt i den här mappen/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /Lägg till konto/ }));
    expect(screen.getByRole("button", { name: /Fortsätt/ })).toBeDefined();
  });
});
