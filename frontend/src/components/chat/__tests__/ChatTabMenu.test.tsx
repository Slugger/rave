import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatPanel } from "../ChatPanel";
import { useUiStore } from "@/stores/useUiStore";
import { CHAT_ON, json, stubChatServer } from "@/test/chatServer";

vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => true }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const INVITE = { id: "!party:chat.example.com", name: "Party planning", network: null, inviter: "@bob:chat.example.com", inviter_name: "Bob" };

function renderPanel() {
  stubChatServer({
    "GET /chat/state": () => json(200, CHAT_ON),
    "GET /chat/rooms": () => json(200, { rooms: [], invite_list: [INVITE] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ChatPanel />
    </QueryClientProvider>,
  );
}

beforeEach(() => useUiStore.setState({ viewMode: "chat", chatRoomId: null, settingsTab: "" }));
afterEach(() => vi.unstubAllGlobals());

describe("Chat tab menu (phones)", () => {
  it("shows the ☰ in the chat header and opens a drawer with Settings", async () => {
    renderPanel();
    const button = await screen.findByRole("button", { name: "Open menu" });
    const drawer = screen.getByTestId("tab-drawer");
    expect(drawer.hasAttribute("inert")).toBe(true);

    fireEvent.click(button);
    expect(drawer.hasAttribute("inert")).toBe(false);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const dialog = screen.getByRole("dialog", { name: "Chat" });
    expect(within(dialog).getByRole("button", { name: "Saved messages" })).toBeTruthy();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: /Invitations/ })).toBeTruthy());

    fireEvent.click(within(dialog).getByRole("button", { name: "Settings" }));
    expect(useUiStore.getState().viewMode).toBe("settings");
    expect(drawer.hasAttribute("inert")).toBe(true);
  });

  it("Chat settings opens Settings at the Chat tab", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Open menu" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Chat settings" }));
    expect(useUiStore.getState().viewMode).toBe("settings");
    expect(useUiStore.getState().settingsTab).toBe("chat");
  });

  it("Saved messages shows the saved list; Escape and the backdrop close the drawer", async () => {
    renderPanel();
    const button = await screen.findByRole("button", { name: "Open menu" });
    const drawer = screen.getByTestId("tab-drawer");

    fireEvent.click(button);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(drawer.hasAttribute("inert")).toBe(true);

    fireEvent.click(button);
    fireEvent.click(screen.getByTestId("tab-drawer-backdrop"));
    expect(drawer.hasAttribute("inert")).toBe(true);

    fireEvent.click(button);
    fireEvent.click(within(drawer).getByRole("button", { name: "Saved messages" }));
    expect(drawer.hasAttribute("inert")).toBe(true);
    expect(screen.getByTestId("chat-filter-saved").closest("button")?.getAttribute("aria-pressed")).toBe("true");
  });
});
