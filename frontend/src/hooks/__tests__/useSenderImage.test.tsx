import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { state, apiGet } = vi.hoisted(() => ({
  state: { capabilities: ["avatars"] as string[], senderImages: "contacts,bimi" as string | undefined, account: "acc1" },
  apiGet: vi.fn(async (path: string) => {
    const emails = decodeURIComponent(path.split("emails=")[1] ?? "").split(",");
    return { avatars: Object.fromEntries(emails.map((e) => [e, e.startsWith("logo") ? `/avatars/img/${e}` : null])) };
  }),
}));

vi.mock("@/lib/api", () => ({ apiGet }));
vi.mock("@/hooks/usePgp", () => ({
  useServerCapability: (cap: string) => state.capabilities.includes(cap),
}));
vi.mock("@/hooks/useDisplayPreferences", () => ({
  useDisplayPreferences: () => ({ data: { sender_images: state.senderImages } }),
}));
vi.mock("@/hooks/useContactPhotos", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useContactPhotos")>()),
  useContactPhotos: () => ({ data: undefined }),
}));
vi.mock("@/stores/useAuthStore", () => {
  const useAuthStore = (sel: (s: { activeAccountId: string }) => unknown) => sel({ activeAccountId: state.account });
  useAuthStore.getState = () => ({ activeAccountId: state.account });
  return { useAuthStore };
});

import { useSenderImage, useSenderImageSettings } from "../useSenderImage";

function Settings() {
  useSenderImageSettings();
  return null;
}

function Circle({ address }: { address: string }) {
  const src = useSenderImage(address);
  return <span data-testid={`circle-${address}`}>{src ?? "letter"}</span>;
}

afterEach(() => {
  apiGet.mockClear();
  state.capabilities = ["avatars"];
  state.senderImages = "contacts,bimi";
});

describe("useSenderImage with the shared settings", () => {
  it("asks the server in one request for the rows shown, and shows what it found", async () => {
    render(
      <>
        <Settings />
        <Circle address="logo1@shop.example" />
        <Circle address="Logo1@Shop.example" />
        <Circle address="anna@example.com" />
      </>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("circle-logo1@shop.example").textContent).toBe(
        "/api/avatars/img/logo1@shop.example?account_id=acc1",
      ),
    );
    expect(screen.getByTestId("circle-Logo1@Shop.example").textContent).toBe(
      "/api/avatars/img/logo1@shop.example?account_id=acc1",
    );
    expect(screen.getByTestId("circle-anna@example.com").textContent).toBe("letter");
    expect(apiGet).toHaveBeenCalledTimes(1);
  });

  it("asks nothing in the demo, without AVATARS_ENABLED or with only contact photos", async () => {
    for (const setup of [
      () => (state.capabilities = ["avatars", "demo"]),
      () => (state.capabilities = []),
      () => (state.senderImages = "contacts"),
    ]) {
      setup();
      const { unmount } = render(
        <>
          <Settings />
          <Circle address="logo2@shop.example" />
        </>,
      );
      await act(() => new Promise((r) => setTimeout(r, 60)));
      expect(screen.getByTestId("circle-logo2@shop.example").textContent).toBe("letter");
      unmount();
      state.capabilities = ["avatars"];
      state.senderImages = "contacts,bimi";
    }
    expect(apiGet).not.toHaveBeenCalled();
  });
});
