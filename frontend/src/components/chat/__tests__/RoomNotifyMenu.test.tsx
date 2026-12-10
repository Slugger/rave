import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoomList } from "../RoomList";
import { CHAT_ROOMS_KEY } from "@/hooks/useChat";
import { callsTo, json, stubChatServer } from "@/test/chatServer";
import type { ChatRoom } from "@/types/chat";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const room = (over: Partial<ChatRoom>): ChatRoom => ({
  id: "!club:chat.example.com",
  name: "Football club",
  network: "whatsapp",
  is_group: true,
  direct: false,
  unread: 4,
  notifications: 4,
  ts: Date.now(),
  last: { sender: "bob", sender_name: "Bob", body: "Training at six", own: false },
  avatar: null,
  notify: "all",
  notify_custom: false,
  snoozed_until: null,
  ...over,
});

const PATH = `/chat/rooms/${encodeURIComponent("!club:chat.example.com")}/notify`;

function setup(r: ChatRoom, answer: Partial<ChatRoom> = {}) {
  const fetchMock = stubChatServer({
    [`PUT ${PATH}`]: () => json(200, { room: { ...r, ...answer } }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(CHAT_ROOMS_KEY, { rooms: [r], invites: 0 });
  const onOpen = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <RoomList rooms={[r]} loading={false} error={false} activeId={null} onOpen={onOpen} />
    </QueryClientProvider>,
  );
  const body = () => JSON.parse(String(callsTo(fetchMock, "PUT", PATH)[0][1]?.body));
  return { fetchMock, client, onOpen, body };
}

afterEach(() => vi.unstubAllGlobals());

describe("a chat's notification menu", () => {
  it("opens on right-click with the levels and the snoozes; choosing one sets it", async () => {
    const { client, onOpen, body } = setup(room({}), { notify: "mentions", notify_custom: true });
    fireEvent.contextMenu(screen.getByTestId("chat-room-row"), { clientX: 20, clientY: 20 });
    const menu = screen.getByRole("menu");
    const radios = within(menu).getAllByRole("menuitemradio");
    expect(radios.map((r) => [r.textContent, r.getAttribute("aria-checked")])).toEqual([
      ["All messages", "true"],
      ["Mentions and replies only", "false"],
      ["Off", "false"],
    ]);
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Mute for 1 hour",
      "Mute for 8 hours",
      "Mute until tomorrow 08:00",
      "Mute for a week",
    ]);
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Mentions and replies only" }));
    await waitFor(() => expect(body()).toEqual({ level: "mentions" }));
    expect(onOpen).not.toHaveBeenCalled();
    await waitFor(() =>
      expect((client.getQueryData(CHAT_ROOMS_KEY) as { rooms: ChatRoom[] }).rooms[0].notify).toBe("mentions"),
    );
  });

  it("snoozes for an hour from the ⋮ button", async () => {
    const before = Date.now();
    const { body } = setup(room({}));
    fireEvent.click(screen.getByRole("button", { name: "Notifications for Football club" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Mute for 1 hour" }));
    await waitFor(() => expect(body().snooze_until).toBeGreaterThanOrEqual(before + 3_600_000));
    expect(body().snooze_until).toBeLessThan(before + 3_700_000);
  });

  it("while snoozed: until when, and unmute now", async () => {
    const until = Date.now() + 2 * 3_600_000;
    const { body } = setup(room({ notify: "off", notify_custom: true, snoozed_until: until }));
    fireEvent.contextMenu(screen.getByTestId("chat-room-row"), { clientX: 20, clientY: 20 });
    const menu = screen.getByRole("menu");
    expect(within(menu).getAllByRole("menuitemradio").map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "false", "false"]);
    expect((within(menu).getByRole("menuitem", { name: /^Muted until / }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(menu).queryByRole("menuitem", { name: "Mute for 1 hour" })).toBeNull();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Unmute now" }));
    await waitFor(() => expect(body()).toEqual({ unsnooze: true }));
  });
});

describe("a muted chat's row", () => {
  it("keeps its own count, greyed, with a bell-off mark", () => {
    setup(room({ notify: "off", notify_custom: true }));
    const row = screen.getByTestId("chat-room-row");
    expect(within(row).getByTestId("chat-notify-mark").getAttribute("data-notify")).toBe("off");
    expect(within(row).getByRole("img", { name: "Notifications off" })).toBeTruthy();
    const badge = row.querySelector("[data-unread-badge]") as HTMLElement;
    expect(badge.textContent).toBe("4");
    expect(badge.className).toContain("text-muted-foreground");
  });

  it("mentions only: a mark, and the count as usual", () => {
    setup(room({ notify: "mentions", notify_custom: true }));
    const row = screen.getByTestId("chat-room-row");
    expect(within(row).getByRole("img", { name: "Mentions and replies only" })).toBeTruthy();
    expect((row.querySelector("[data-unread-badge]") as HTMLElement).className).toContain("bg-primary");
  });

  it("every message: no mark", () => {
    setup(room({}));
    expect(screen.queryByTestId("chat-notify-mark")).toBeNull();
  });
});
