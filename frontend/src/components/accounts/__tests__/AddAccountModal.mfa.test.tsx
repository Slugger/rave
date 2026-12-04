import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiRequestError } from "@/lib/apiErrors";

const apiPost = vi.fn();
const fetchAccounts = vi.fn();
vi.mock("@/lib/api", () => ({
  apiPost: (...a: unknown[]) => apiPost(...a),
  fetchAccounts: () => fetchAccounts(),
}));
vi.mock("@/lib/persistCache", () => ({ dropCache: vi.fn(async () => {}) }));
const setActiveAccount = vi.fn();
vi.mock("@/stores/useAuthStore", () => ({
  useAuthStore: (sel: (s: unknown) => unknown) => sel({ setAccounts: vi.fn(), setActiveAccount }),
}));

import { AddAccountModal } from "../AddAccountModal";

beforeEach(() => {
  apiPost.mockReset();
  fetchAccounts.mockReset().mockResolvedValue({ accounts: [] });
  setActiveAccount.mockReset();
});

function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

function signIn() {
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "a@b.se" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "pw" } });
  fireEvent.submit(screen.getByLabelText("Email address").closest("form")!);
}

describe("adding an account with two-factor authentication", () => {
  it("asks for the code and sends the login again with it", async () => {
    apiPost.mockResolvedValueOnce({ mfa_required: true }).mockResolvedValueOnce({ account: { id: "acc2" } });
    const onClose = vi.fn();
    render(<AddAccountModal open onClose={onClose} />, { wrapper });
    signIn();

    const code = await screen.findByLabelText("Verification code");
    fireEvent.change(code, { target: { value: "123 456" } });
    fireEvent.submit(code.closest("form")!);

    await waitFor(() => expect(setActiveAccount).toHaveBeenCalledWith("acc2"));
    expect(apiPost).toHaveBeenCalledTimes(2);
    expect(apiPost.mock.calls[1][1]).toMatchObject({ email: "a@b.se", password: "pw", totp_code: "123456" });
    expect(onClose).toHaveBeenCalled();
  });

  it("says the password or code was wrong on the code step", async () => {
    apiPost
      .mockResolvedValueOnce({ mfa_required: true })
      .mockRejectedValueOnce(new ApiRequestError({ code: "INVALID_CREDENTIALS", message: "Invalid credentials" }, 401));
    render(<AddAccountModal open onClose={vi.fn()} />, { wrapper });
    signIn();
    const code = await screen.findByLabelText("Verification code");
    fireEvent.change(code, { target: { value: "000000" } });
    fireEvent.submit(code.closest("form")!);
    expect(await screen.findByText("Wrong password or verification code")).toBeTruthy();
  });
});
