import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomView } from "../RoomView";
import { RoomList } from "../RoomList";
import { json, stubChatServer } from "@/test/chatServer";
import { applyTyping, useChatTypingStore } from "@/lib/chatTyping";
import type { ChatMessage, ChatRoom } from "@/types/chat";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const T0 = new Date(2026, 5, 1, 12, 0).getTime();
const ROOM: ChatRoom = {
  id: "!team:chat.example.com",
  name: "Team",
  network: null,
  is_group: true,
  direct: false,
  unread: 0,
  notifications: 0,
  ts: T0,
  last: { sender: "@bob:chat.example.com", sender_name: "Bob", kind: "message", msgtype: "m.text", filename: null, body: "hello", formatted: null, own: false },
  avatar: null,
};
const enc = encodeURIComponent(ROOM.id);
const msg: ChatMessage = {
  event_id: "$e1",
  sender: "@bob:chat.example.com",
  sender_name: "Bob",
  own: false,
  ts: T0,
  body: "message 1",
  formatted: null,
  kind: "message",
  msgtype: "m.text",
};

function setup(prefs: Record<string, unknown> = {}) {
  const typing: boolean[] = [];
  stubChatServer({
    [`GET /chat/rooms/${enc}/timeline?back=50`]: () => json(200, { messages: [msg], utd: 0, prev_available: false }),
    [`POST /chat/rooms/${enc}/messages`]: () => json(200, { status: "queued" }),
    [`GET /chat/rooms/${enc}/members`]: () => json(200, { members: [] }),
    [`POST /chat/rooms/${enc}/read`]: () => json(200, { status: "ok" }),
    [`PUT /chat/rooms/${enc}/typing`]: (body) => {
      typing.push((body as { typing: boolean }).typing);
      return json(200, { status: "ok" });
    },
    "POST /chat/viewing": () => json(200, { status: "ok" }),
    "GET /settings/display": () => json(200, prefs),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RoomView room={ROOM} />
    </QueryClientProvider>,
  );
  return { typing, client };
}

const box = () => screen.getByLabelText("Write a message") as HTMLTextAreaElement;

beforeEach(() => useChatTypingStore.setState({ rooms: {} }));
afterEach(() => vi.unstubAllGlobals());

describe("typing", () => {
  it("tells the room while the user types, and stops when the field is cleared", async () => {
    const { typing } = setup();
    await screen.findByText("message 1");
    await waitFor(() => expect(screen.getByLabelText("Write a message")).toBeTruthy());
    fireEvent.change(box(), { target: { value: "h" } });
    fireEvent.change(box(), { target: { value: "he" } });
    await waitFor(() => expect(typing).toEqual([true]));
    fireEvent.change(box(), { target: { value: "" } });
    await waitFor(() => expect(typing).toEqual([true, false]));
  });

  it("stops when the message is sent", async () => {
    const { typing } = setup();
    await screen.findByText("message 1");
    fireEvent.change(box(), { target: { value: "hi there" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(typing).toEqual([true, false]));
  });

  it("sends nothing with Settings → Chat → Show when I'm typing off", async () => {
    const { client } = setup({ chat_send_typing: false });
    await screen.findByText("message 1");
    await waitFor(() => expect(client.getQueryData(["display-preferences"])).toEqual({ chat_send_typing: false }));
    const calls = vi.mocked(fetch).mock.calls.length;
    fireEvent.change(box(), { target: { value: "secret" } });
    fireEvent.change(box(), { target: { value: "" } });
    await new Promise((r) => setTimeout(r, 20));
    expect(vi.mocked(fetch).mock.calls.slice(calls).some(([input]) => String(input).includes("/typing"))).toBe(false);
  });

  it("shows who is typing above the composer and in the chat list", async () => {
    setup();
    await screen.findByText("message 1");
    expect(screen.getByTestId("chat-typing").textContent).toBe("");
    act(() => applyTyping(ROOM.id, [{ user_id: "@bob:chat.example.com", name: "Bob" }]));
    expect(screen.getByTestId("chat-typing").textContent).toBe("Bob is typing…");
    act(() =>
      applyTyping(ROOM.id, [
        { user_id: "@bob:chat.example.com", name: "Bob" },
        { user_id: "@carol:chat.example.com", name: "Carol" },
        { user_id: "@dave:chat.example.com", name: "Dave" },
      ]),
    );
    expect(screen.getByTestId("chat-typing").textContent).toBe("Bob and 2 others are typing…");
    act(() => applyTyping(ROOM.id, []));
    expect(screen.getByTestId("chat-typing").textContent).toBe("");
  });

  it("shows typing… in the list row instead of the last message", () => {
    stubChatServer({});
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <RoomList rooms={[ROOM]} loading={false} error={false} activeId={null} onOpen={() => {}} />
      </QueryClientProvider>,
    );
    expect(screen.queryByTestId("chat-row-typing")).toBeNull();
    act(() => applyTyping(ROOM.id, [{ user_id: "@bob:chat.example.com", name: "Bob" }]));
    expect(screen.getByTestId("chat-row-typing").textContent).toBe("typing…");
    act(() => useChatTypingStore.getState().sent(ROOM.id, "@bob:chat.example.com"));
    expect(screen.queryByTestId("chat-row-typing")).toBeNull();
  });
});
