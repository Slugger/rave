import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { UsersSettings } from "../UsersSettings";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ANNA = { id: "acc-1", email: "anna@example.com", imapHost: "imap", smtpHost: "smtp", isAdmin: true };
const OTP = "abcd-efgh-jkmn-pqrs-tuvw-xyz2";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const reauthRequired = () =>
  json(401, { error: { code: "REAUTH_REQUIRED", message: "Enter your password again to continue", status: 401 } });

const USERS = [
  { login: "anna@example.com", isAdmin: true, disabled: false, disabledAt: null, createdAt: null, createdBy: null, lastLoginAt: 1700000000, mustChangePassword: false, dataBytes: 2048, totp: false },
  { login: "carol@example.com", isAdmin: false, disabled: false, disabledAt: null, createdAt: 1700000000, createdBy: "anna@example.com", lastLoginAt: null, mustChangePassword: true, dataBytes: null, totp: null },
];

/** A server whose admin routes want a re-authentication until /admin/reauth got the password. */
function stubServer({ reauthed, twoStepRequired = false }: { reauthed: boolean; twoStepRequired?: boolean }) {
  const state = { reauthed };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(/^.*\/api/, "");
    const method = init?.method ?? "GET";
    if (path === "/auth/accounts") return json(200, { accounts: [ANNA] });
    if (path === "/mfa/status") return json(200, { totp_enabled: false, passkey_count: 0, passkey_only: false });
    if (twoStepRequired && path.startsWith("/admin/")) {
      return json(403, { error: { code: "ADMIN_2FA_REQUIRED", message: "Administrators must turn on two-step verification first", status: 403 } });
    }
    if (path === "/admin/reauth" && method === "POST") {
      if (JSON.parse(String(init?.body)).password !== "anna-secret") {
        return json(403, { error: { code: "INVALID_CURRENT_PASSWORD", message: "wrong", status: 403 } });
      }
      state.reauthed = true;
      return json(200, { status: "ok" });
    }
    if (!state.reauthed) return reauthRequired();
    if (path === "/admin/users" && method === "GET") return json(200, { users: USERS });
    if (path.startsWith("/admin/log")) return json(200, { entries: [{ id: 1, at: 1700000000, admin: "anna@example.com", action: "add_user", target: "carol@example.com", detail: null }] });
    if (path === "/admin/users" && method === "POST") return json(201, { login: JSON.parse(String(init?.body)).login, password: OTP });
    return json(404, { error: { code: "NOT_FOUND", message: path, status: 404 } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const calls = (fetchMock: ReturnType<typeof vi.fn>, path: string) =>
  fetchMock.mock.calls.filter(([input]) => String(input).endsWith(`/api${path}`)).length;

function renderUsers() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <UsersSettings />
    </QueryClientProvider>,
  );
}

describe("UsersSettings", () => {
  beforeEach(() => {
    useAuthStore.setState({ accounts: [ANNA], activeAccountId: ANNA.id });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks for the password again and retries the calls that needed it", async () => {
    const fetchMock = stubServer({ reauthed: false });
    renderUsers();

    // One dialog for the list and the log, which both failed.
    const dialog = await screen.findByRole("dialog", { name: "Confirm it is you" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);

    fireEvent.change(within(dialog).getByLabelText("Your password"), { target: { value: "wrong" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }));
    expect(await within(dialog).findByRole("alert")).toBeDefined();

    fireEvent.change(within(dialog).getByLabelText("Your password"), { target: { value: "anna-secret" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }));

    expect(await screen.findByText("carol@example.com", { selector: "div" })).toBeDefined();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls(fetchMock, "/admin/reauth")).toBe(2);
    expect(calls(fetchMock, "/admin/users")).toBe(2);
    // The log came back too.
    expect(await screen.findByText("User added")).toBeDefined();
  });

  it("adds a user and shows the generated password only once", async () => {
    const fetchMock = stubServer({ reauthed: true });
    renderUsers();
    await screen.findByText("carol@example.com", { selector: "div" });

    // No actions on oneself (or another administrator), they are on carol's row.
    const rows = screen.getAllByRole("row");
    expect(within(rows[1]).queryByRole("button", { name: "Reset password" })).toBeNull();
    expect(within(rows[2]).getByRole("button", { name: "Reset password" })).toBeDefined();
    // Two-step verification is recommended to an administrator without it.
    expect(screen.getByText("Turn on two-step verification")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Add user" }));
    const addDialog = screen.getByRole("dialog", { name: "Add user" });
    fireEvent.change(within(addDialog).getByLabelText("Login"), { target: { value: "Dave@Example.com" } });
    fireEvent.click(within(addDialog).getByRole("button", { name: "Add user" }));

    const shown = await screen.findByRole("dialog", { name: "One-time password" });
    expect(within(shown).getByTestId("one-time-password").textContent).toBe(OTP);
    expect(within(shown).getByText(/shown only once/)).toBeDefined();
    expect(JSON.parse(String(fetchMock.mock.calls.find(([i, init]) => String(i).endsWith("/api/admin/users") && init?.method === "POST")?.[1]?.body))).toEqual({ login: "dave@example.com" });

    fireEvent.click(within(shown).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByText(OTP)).toBeNull());
  });

  it("shows that two-step verification is required, with the way to Security, instead of the users", async () => {
    const fetchMock = stubServer({ reauthed: true, twoStepRequired: true });
    const setSettingsTab = vi.fn();
    useUiStore.setState({ setSettingsTab });
    renderUsers();

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Two-step verification is required")).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add user" })).toBeNull();
    // Not the recommendation as well, and no password dialog.
    expect(screen.queryByText("Turn on two-step verification")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls(fetchMock, "/admin/reauth")).toBe(0);

    fireEvent.click(within(alert).getByRole("button", { name: "Open Security" }));
    expect(setSettingsTab).toHaveBeenCalledWith("security");
  });
});
