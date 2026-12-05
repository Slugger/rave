import { fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { useAuthStore } from "@/stores/useAuthStore";
import type { Identity } from "@/types/identity";
import { MailboxSettings } from "../accounts/MailboxSettings";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiGet: api.get, apiPost: api.post, apiPut: api.put, apiDelete: api.del }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The signature editor is not what is tested here.
vi.mock("next/dynamic", () => ({ default: () => () => null }));

const base: Identity = { id: 1, display_name: "Anna", email: "anna@here.example", signature_html: "", is_default: true, created_at: "", updated_at: "", account_id: null, reply_to: "", smtp: null };
const identities: Identity[] = [
  base,
  { ...base, id: 2, email: "info@here.example", is_default: false, reply_to: "support@here.example" },
  { ...base, id: 3, email: "anna@gmail.com", is_default: false, account_id: 9 },
];

function renderIt(locale: "en" | "sv" = "en") {
  return renderWithIntl(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MailboxSettings />
    </QueryClientProvider>,
    { locale },
  );
}

describe("Your mailbox", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ accounts: [{ id: "acc-1", email: "anna@here.example", imapHost: "mail.here.example", smtpHost: "" }], activeAccountId: "acc-1" });
    api.get.mockImplementation(async (path: string) => {
      if (path === "/health") return { status: "ok", capabilities: ["identity_smtp"] };
      if (path === "/identities") return { identities };
      if (path === "/fetch-accounts") return { accounts: [], lmtp: false, allow_plain: false, oauth: [] };
      if (path === "/account/export-notice") return { exportedAt: null };
      throw new Error(`unexpected GET ${path}`);
    });
  });

  it("shows the mailbox and only its own addresses, with their Reply-To", async () => {
    renderIt();
    expect(await screen.findByText("Server: mail.here.example")).toBeDefined();
    expect(screen.getAllByTestId("identity-row")).toHaveLength(2);
    expect(screen.queryByText(/anna@gmail.com/)).toBeNull();
    expect(screen.getByText(/replies to support@here.example/)).toBeDefined();
  });

  it("saves a Reply-To", async () => {
    api.put.mockResolvedValue({});
    renderIt();
    fireEvent.click(await screen.findByRole("button", { name: "Edit info@here.example" }));
    fireEvent.change(screen.getByLabelText("Reply-To"), { target: { value: "help@here.example" } });
    fireEvent.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith("/identities/2", expect.objectContaining({ reply_to: "help@here.example" })));
  });

  it("speaks Swedish", async () => {
    renderIt("sv");
    expect(await screen.findByText("Adresser")).toBeDefined();
    expect(screen.getByText(/svar till support@here.example/)).toBeDefined();
    expect(screen.getByRole("button", { name: /Lägg till adress/ })).toBeDefined();
  });

  it("tells the user an administrator exported the mailbox, until dismissed", async () => {
    const base = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path === "/account/export-notice" ? { exportedAt: Date.UTC(2026, 11, 3, 12) / 1000 } : base(path),
    );
    api.post.mockResolvedValue({ status: "dismissed" });
    renderIt();
    const notice = await screen.findByText(/Your mailbox was exported by an administrator on/);
    expect(notice.textContent).toMatch(/2026/);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/account/export-notice/dismiss", {}));
    await waitFor(() => expect(screen.queryByText(/was exported by an administrator/)).toBeNull());
  });

  it("shows no notice when the mailbox was not exported, and the notice in Swedish", async () => {
    renderIt();
    await screen.findByText("Server: mail.here.example");
    expect(screen.queryByText(/exported by an administrator/)).toBeNull();

    const base = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path === "/account/export-notice" ? { exportedAt: Date.UTC(2026, 11, 3, 12) / 1000 } : base(path),
    );
    renderIt("sv");
    expect(await screen.findByText(/Din brevlåda exporterades av en administratör den/)).toBeDefined();
    expect(screen.getByRole("button", { name: "Stäng" })).toBeDefined();
  });
});
