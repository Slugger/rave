import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchAccounts = vi.fn();
vi.mock("@/lib/api", () => ({ fetchAccounts: () => fetchAccounts() }));

import { useMailtoLaunch } from "../useMailtoLaunch";
import { useComposeStore } from "@/stores/useComposeStore";

beforeEach(() => {
  sessionStorage.clear();
  useComposeStore.getState().reset();
  fetchAccounts.mockReset();
  window.history.replaceState(null, "", "/mail?mailto=mailto%3Aanna%40example.com%3Fsubject%3DHej");
});

describe("opening Rave from a mailto: link", () => {
  it("keeps the link through the login and opens the message once signed in", async () => {
    fetchAccounts.mockRejectedValueOnce(new Error("401"));
    const first = renderHook(() => useMailtoLaunch());
    await waitFor(() => expect(fetchAccounts).toHaveBeenCalledTimes(1));
    first.unmount();
    expect(window.location.search).toBe("");
    expect(useComposeStore.getState().isOpen).toBe(false);

    // Back from the login page, without the link in the address.
    fetchAccounts.mockResolvedValueOnce({ accounts: [{ id: "a1" }] });
    renderHook(() => useMailtoLaunch());
    await waitFor(() => expect(useComposeStore.getState().isOpen).toBe(true));
    expect(useComposeStore.getState().to).toBe("anna@example.com");
    expect(useComposeStore.getState().subject).toBe("Hej");

    // Used once: a later visit does not open it again.
    useComposeStore.getState().reset();
    fetchAccounts.mockResolvedValue({ accounts: [{ id: "a1" }] });
    renderHook(() => useMailtoLaunch());
    await new Promise((r) => setTimeout(r, 20));
    expect(useComposeStore.getState().isOpen).toBe(false);
  });
});
