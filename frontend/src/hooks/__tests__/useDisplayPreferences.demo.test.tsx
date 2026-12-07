import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

let demo = true;
vi.mock("@/hooks/usePgp", () => ({ useServerCapability: (name: string) => name === "demo" && demo }));
const apiGet = vi.fn();
const apiPut = vi.fn();
vi.mock("@/lib/api", () => ({ apiGet: (...a: unknown[]) => apiGet(...a), apiPut: (...a: unknown[]) => apiPut(...a) }));

import { useDisplayPreferences, useUpdateDisplayPreferences } from "../useDisplayPreferences";

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return Wrapper;
}

describe("display preferences in the demo", () => {
  beforeEach(() => {
    localStorage.clear();
    apiGet.mockReset().mockResolvedValue({ theme: "system", density: "comfortable" });
    apiPut.mockReset().mockResolvedValue({ theme: "dark", density: "comfortable" });
  });

  it("keeps a change in this browser and never writes the shared account", async () => {
    demo = true;
    const { result } = renderHook(() => ({ prefs: useDisplayPreferences(), update: useUpdateDisplayPreferences() }), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.prefs.data?.theme).toBe("system"));
    await act(() => result.current.update.mutateAsync({ theme: "dark" }));
    await waitFor(() => expect(result.current.prefs.data?.theme).toBe("dark"));
    expect(apiPut).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem("rave-demo-display")!)).toEqual({ theme: "dark" });
  });

  it("writes the account outside the demo", async () => {
    demo = false;
    const { result } = renderHook(() => ({ prefs: useDisplayPreferences(), update: useUpdateDisplayPreferences() }), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.prefs.data).toBeTruthy());
    await act(() => result.current.update.mutateAsync({ theme: "dark" }));
    expect(apiPut).toHaveBeenCalledWith("/settings/display", { theme: "dark" });
    expect(localStorage.getItem("rave-demo-display")).toBeNull();
  });
});
