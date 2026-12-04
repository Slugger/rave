import { fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { useAuthStore } from "@/stores/useAuthStore";
import type { FetchAccount } from "@/hooks/useFetchAccounts";
import { OtherAccountsSettings } from "../OtherAccountsSettings";

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  apiGet: api.get,
  apiPost: api.post,
  apiPut: api.put,
  apiDelete: api.del,
}));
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
  auth: "password",
  fetch_spam: true,
  enabled: true,
  apply_filters: true,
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
};

let accounts: FetchAccount[] = [];
let oauth: string[] = [];

function renderIt(locale: "en" | "sv" = "en") {
  return renderWithIntl(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <OtherAccountsSettings />
    </QueryClientProvider>,
    { locale },
  );
}

describe("OtherAccountsSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ activeAccountId: "acc-1" });
    accounts = [];
    oauth = [];
    api.get.mockImplementation(async (path: string) => {
      if (path === "/fetch-accounts") return { accounts, lmtp: true, allow_plain: false, oauth };
      if (path.startsWith("/fetch-accounts/autoconfig")) {
        return {
          server: { source: "ispdb", host: "imap.gmail.com", port: 993, security: "tls", username: "anna@gmail.com" },
          provider: "google",
          hint: "app_password",
        };
      }
      throw new Error(`unexpected GET ${path}`);
    });
  });

  it("adds an account: finds the server, tests the connection, saves", async () => {
    api.post.mockImplementation(async (path: string) => {
      if (path === "/fetch-accounts/test") return { ok: true, folders: 9, spam_folder: "[Gmail]/Spam", trash_folder: "[Gmail]/Trash", all_mail: true };
      if (path === "/fetch-accounts") {
        accounts = [gmail];
        return gmail;
      }
      throw new Error(`unexpected POST ${path}`);
    });
    renderIt();
    await screen.findByText(/No other accounts yet/);
    fireEvent.click(screen.getByRole("button", { name: /Add account/ }));
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "anna@gmail.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Find settings/ }));
    await screen.findByText(/Thunderbird's database/);
    expect(screen.getByText(/use an app password/)).toBeDefined();
    expect((screen.getByLabelText("IMAP server") as HTMLInputElement).value).toBe("imap.gmail.com");
    expect((screen.getByLabelText("Username") as HTMLInputElement).value).toBe("anna@gmail.com");

    fireEvent.change(screen.getByLabelText("Password or app password"), { target: { value: "app-pass" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Also fetch its spam folder/ }));
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByText(/Connected: 9 folders found. Spam folder: \[Gmail\]\/Spam./);

    fireEvent.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/fetch-accounts", expect.anything()));
    const sent = api.post.mock.calls.find((c) => c[0] === "/fetch-accounts")![1];
    expect(sent).toMatchObject({
      host: "imap.gmail.com",
      port: 993,
      security: "tls",
      username: "anna@gmail.com",
      password: "app-pass",
      fetch_spam: true,
      apply_filters: true,
      cleanup_days: null,
      backfill_days: null,
    });
    await screen.findByText("anna@gmail.com · imap.gmail.com");
  });

  it("shows a failed test in words", async () => {
    const { ApiRequestError } = await import("@/lib/apiErrors");
    api.post.mockRejectedValue(new ApiRequestError({ code: "FETCH_AUTH_FAILED", message: "rejected" }, 400));
    renderIt();
    fireEvent.click(await screen.findByRole("button", { name: /Add account/ }));
    fireEvent.change(screen.getByLabelText("IMAP server"), { target: { value: "mail.example.se" } });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "bo" } });
    fireEvent.change(screen.getByLabelText("Password or app password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByText("The other account's server rejected the username or password");
  });

  it("previews a cleanup and lists what is kept", async () => {
    accounts = [gmail];
    api.post.mockResolvedValue({
      trash: "[Gmail]/Trash",
      folders: ["[Gmail]/All Mail"],
      by_ledger: 120,
      by_local: 30,
      kept: 3,
      not_delivered: 1,
      kept_examples: [
        { folder: "[Gmail]/All Mail", date: "", from: "anna@gmail.com", subject: "Sent on the web", reason: "not_here", detail: null },
        { folder: "[Gmail]/All Mail", date: "", from: "big@x", subject: "Video", reason: "not_delivered", detail: "skipped: too large (80.0 MB)" },
      ],
      capped: false,
      moved: 0,
    });
    renderIt();
    expect(await screen.findByText(/3 messages today/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Preview cleanup" }));
    const plan = await screen.findByTestId("cleanup-plan");
    expect(api.post).toHaveBeenCalledWith("/fetch-accounts/1/cleanup", { days: 7, execute: false });
    expect(plan.textContent).toContain("150 messages older than 7 days would move to [Gmail]/Trash.");
    expect(plan.textContent).toContain("Fetched by Rave: 120, found here: 30.");
    expect(plan.textContent).toContain("Kept: 3 messages not on this server.");
    expect(plan.textContent).toContain("1 of them was fetched but never delivered here, so it stays.");
    expect(plan.textContent).toContain("Sent on the web — anna@gmail.com ([Gmail]/All Mail): not on this server");
    expect(plan.textContent).toContain("Video — big@x ([Gmail]/All Mail): not delivered here (skipped: too large (80.0 MB))");
  });

  it("offers Sign in with Google for a Gmail address and carries the options", async () => {
    oauth = ["google", "microsoft"];
    api.post.mockResolvedValue({ url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" });
    const assign = vi.fn();
    const loc = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...loc, search: "", set href(v: string) { assign(v); } },
    });
    try {
      renderIt();
      fireEvent.click(await screen.findByRole("button", { name: /Add account/ }));
      fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "anna@gmail.com" } });
      fireEvent.click(screen.getByRole("button", { name: /Find settings/ }));
      await screen.findByText(/Thunderbird's database/);
      expect(screen.queryByText(/use an app password/)).toBeNull();
      expect(screen.getByRole("button", { name: "Sign in with Microsoft" })).toBeDefined();
      fireEvent.click(screen.getByRole("checkbox", { name: /Clean up at the source/ }));
      fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?x=1"));
      expect(api.post).toHaveBeenCalledWith("/fetch-accounts/oauth/google/start", {
        name: "anna@gmail.com",
        fetch_spam: false,
        apply_filters: true,
        cleanup_days: 7,
        backfill_days: null,
      });
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: loc });
    }
  });

  it("says how a sign-in went when the provider sends the browser back", async () => {
    window.history.replaceState(null, "", "/mail?fetch_oauth=imap#/settings/otherAccounts");
    renderIt();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/refused IMAP access/)));
    expect(window.location.search).toBe("");
  });

  it("shows mail left at the source", async () => {
    accounts = [{ ...gmail, not_delivered: 2, last_not_delivered: "rejected: 554 5.6.0 Message too big" }];
    renderIt();
    expect(await screen.findByText(/2 messages left at the source, not delivered here. Latest: rejected: 554 5.6.0 Message too big/)).toBeDefined();
  });

  it("speaks Swedish", async () => {
    accounts = [gmail];
    api.post.mockResolvedValue({ trash: "[Gmail]/Trash", folders: [], by_ledger: 1, by_local: 0, kept: 0, not_delivered: 0, kept_examples: [], capped: false, moved: 0 });
    renderIt("sv");
    expect(await screen.findByText("Konton")).toBeDefined();
    expect(screen.getByText(/3 meddelanden i dag/)).toBeDefined();
    expect(screen.getByText(/Rensning: behåller 7 dagar hos källan/)).toBeDefined();
    expect(screen.getByRole("button", { name: /Hämta nu/ })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Förhandsgranska" }));
    const plan = await screen.findByTestId("cleanup-plan");
    expect(plan.textContent).toContain("1 meddelande äldre än 7 dagar skulle flyttas till [Gmail]/Trash.");
    expect(plan.textContent).toContain("Inget behålls.");

    fireEvent.click(screen.getByRole("button", { name: /Lägg till konto/ }));
    expect(screen.getByLabelText("Lösenord eller app-lösenord")).toBeDefined();
    expect(screen.getByRole("button", { name: "Testa anslutningen" })).toBeDefined();
    expect(screen.getByRole("button", { name: /Hitta inställningar/ })).toBeDefined();
    expect(screen.getByText("Rensa hos källan")).toBeDefined();
  });

  it("shows an OAuth account without server or password fields", async () => {
    accounts = [{ ...gmail, auth: "microsoft", host: "outlook.office365.com", username: "bo@hotmail.com" }];
    renderIt();
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.getByText(/Signed in with Microsoft as bo@hotmail.com/)).toBeDefined();
    expect(screen.queryByLabelText("Password or app password")).toBeNull();
    expect(screen.queryByLabelText("IMAP server")).toBeNull();
  });
});
