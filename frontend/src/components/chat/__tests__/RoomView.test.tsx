import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoomView } from "../RoomView";
import { applyChatEvent } from "@/hooks/useChat";
import { callsTo, json, stubChatServer } from "@/test/chatServer";
import type { ChatMessage, ChatRoom } from "@/types/chat";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const T0 = new Date(2026, 5, 1, 12, 0).getTime();
const ROOM: ChatRoom = {
  id: "!family:chat.example.com",
  name: "Family",
  network: "whatsapp",
  is_group: true,
  direct: false,
  unread: 1,
  notifications: 1,
  ts: T0,
  last: null,
  avatar: null,
};
const msg = (n: number, over: Partial<ChatMessage>): ChatMessage => ({
  event_id: `$e${n}`,
  sender: "@bob:chat.example.com",
  sender_name: "Bob",
  own: false,
  ts: T0 + n * 60_000,
  body: `message ${n}`,
  formatted: null,
  kind: "message",
  msgtype: "m.text",
  ...over,
});

const enc = encodeURIComponent(ROOM.id);

function setup(messages: ChatMessage[], older: ChatMessage[] = [], room: ChatRoom = ROOM, chatLayout?: string) {
  const timeline = [...messages];
  const fetchMock = stubChatServer({
    ...(chatLayout ? { "GET /settings/display": () => json(200, { chat_layout: chatLayout }) } : {}),
    [`GET /chat/rooms/${enc}/timeline?back=50`]: () => json(200, { messages: timeline, utd: 0, prev_available: older.length > 0 }),
    [`GET /chat/rooms/${enc}/timeline?back=100`]: () => json(200, { messages: [...older, ...timeline], utd: 0, prev_available: false }),
    [`POST /chat/rooms/${enc}/messages`]: (body) => {
      timeline.push(msg(99, { own: true, sender: "@alice:chat.example.com", sender_name: "Alice", body: (body as { body: string }).body }));
      return json(200, { status: "queued" });
    },
    [`POST /chat/rooms/${enc}/read`]: () => json(200, { status: "ok" }),
    "POST /chat/viewing": () => json(200, { status: "ok" }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RoomView room={room} />
    </QueryClientProvider>,
  );
  return { fetchMock, client, timeline };
}

afterEach(() => vi.unstubAllGlobals());

describe("RoomView", () => {
  it("shows own messages right, others left with the sender's name, and marks read", async () => {
    const { fetchMock } = setup([
      msg(1, {}),
      msg(2, {}),
      msg(3, { own: true, sender: "@alice:chat.example.com", sender_name: "Alice", body: "on my way" }),
      msg(4, { body: null, kind: "utd:unknown" }),
    ]);
    await screen.findByText("message 1");
    const rows = screen.getAllByTestId("chat-message");
    expect(rows.map((r) => r.dataset.own)).toEqual(["false", "false", "true", "false"]);
    expect(rows[2].className).toContain("items-end");
    expect(rows[0].className).toContain("items-start");
    // The sender's name once per run of messages from them.
    expect(screen.getAllByText("Bob")).toHaveLength(2);
    expect(screen.queryByText("Alice")).toBeNull();
    expect(screen.getByText("This message could not be decrypted")).toBeTruthy();
    await waitFor(() => expect(callsTo(fetchMock, "POST", `/chat/rooms/${enc}/read`)).toHaveLength(1));
    expect(JSON.parse(String(callsTo(fetchMock, "POST", `/chat/rooms/${enc}/read`)[0][1]?.body))).toEqual({ event_id: "$e4" });
  });

  it("renders formatted messages sanitized, plain ones with their line breaks", async () => {
    setup([
      msg(1, { body: "x", formatted: '<pre><code>let a = 1;</code></pre><img src=x onerror="alert(1)"><script>alert(2)</script>' }),
      msg(2, { body: "line one\nline two" }),
    ]);
    const html = await screen.findByTestId("chat-html");
    expect(html.querySelector("pre code")?.textContent).toBe("let a = 1;");
    expect(html.querySelector("img, script")).toBeNull();
    expect(screen.getByText(/line one/).textContent).toBe("line one\nline two");
  });

  it("sends with Enter, not with Shift+Enter, and shows the message", async () => {
    const { fetchMock } = setup([msg(1, {})]);
    await screen.findByText("message 1");
    const box = screen.getByLabelText("Write a message");
    fireEvent.change(box, { target: { value: "hello\nthere" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(callsTo(fetchMock, "POST", `/chat/rooms/${enc}/messages`)).toHaveLength(0);

    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(callsTo(fetchMock, "POST", `/chat/rooms/${enc}/messages`)).toHaveLength(1));
    expect(JSON.parse(String(callsTo(fetchMock, "POST", `/chat/rooms/${enc}/messages`)[0][1]?.body))).toEqual({ body: "hello\nthere" });
    expect((box as HTMLTextAreaElement).value).toBe("");
    // Pending until the timeline has it, then the real message (refetched after sending).
    await waitFor(() => expect(screen.queryByTestId("chat-pending")).toBeNull());
    const own = screen.getAllByTestId("chat-message").filter((r) => r.dataset.own === "true");
    expect(own).toHaveLength(1);
    expect(own[0].textContent).toContain("hello");
  });

  it("loads older messages and follows live messages from the WebSocket", async () => {
    const { client, timeline } = setup([msg(5, {})], [msg(1, { body: "the very first" })]);
    await screen.findByText("message 5");
    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));
    await screen.findByText("the very first");
    expect(screen.getByText("Start of the conversation")).toBeTruthy();

    timeline.push(msg(6, { body: "live one" }));
    act(() =>
      applyChatEvent(client, {
        type: "ChatMessage",
        data: { room: ROOM.id, room_name: "Family", sender: "@bob:chat.example.com", body: "live one", event_id: "$e6", ts: T0 + 360_000 },
      }),
    );
    // back=100 is now the query shown: the event refetches it.
    await screen.findByText("live one");
  });

  it("shows media as a placeholder with its file name and caption, and other kinds by name", async () => {
    setup([
      msg(1, { kind: "media", msgtype: "m.image", filename: "IMG_1.jpg", body: null }),
      msg(2, { kind: "media", msgtype: "m.file", filename: "report.pdf", body: "the numbers" }),
      msg(3, { kind: "redacted", body: null, msgtype: null }),
      msg(4, { kind: "other", body: null, msgtype: null }),
    ]);
    const media = await screen.findAllByTestId("chat-media");
    expect(media.map((m) => m.dataset.msgtype)).toEqual(["m.image", "m.file"]);
    expect(media[0].textContent).toBe("Photo · IMG_1.jpg");
    expect(media[1].textContent).toBe("File: report.pdfthe numbers");
    expect(screen.getByText("Message deleted")).toBeTruthy();
    expect(screen.getByText("This kind of message is not shown in Rave yet")).toBeTruthy();
    expect(screen.queryByText("This message could not be decrypted")).toBeNull();
  });

  it("lays a Matrix room out compactly: all on the left, a header per run of one sender", async () => {
    setup(
      [
        msg(1, {}),
        msg(2, {}),
        msg(3, { own: true, sender: "@alice:chat.example.com", sender_name: "Alice", body: "on my way" }),
        msg(30, {}),
      ],
      [],
      { ...ROOM, network: null },
    );
    await screen.findByText("message 1");
    expect(screen.getByTestId("chat-timeline").dataset.layout).toBe("compact");
    const rows = screen.getAllByTestId("chat-message");
    expect(rows.every((r) => !r.className.includes("items-end"))).toBe(true);
    // Bob, Alice (own messages stay on the left with her name), then Bob after a pause.
    expect(screen.getAllByTestId("chat-run-header").map((h) => h.querySelector("span")?.textContent)).toEqual(["Bob", "Alice", "Bob"]);
  });

  it("follows the layout chosen in Settings over the network's default", async () => {
    setup([msg(1, {})], [], ROOM, "compact");
    await screen.findByText("message 1");
    await waitFor(() => expect(screen.getByTestId("chat-timeline").dataset.layout).toBe("compact"));
  });

  it("tells the server the room is open in front while it is, and when it no longer is", async () => {
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const { fetchMock } = setup([msg(1, {})]);
    const viewing = () => callsTo(fetchMock, "POST", "/chat/viewing").map(([, init]) => JSON.parse(String(init?.body)));
    await waitFor(() => expect(viewing()).toEqual([{ room: ROOM.id, open: true }]));
    focus.mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    await waitFor(() => expect(viewing()).toEqual([{ room: ROOM.id, open: true }, { room: ROOM.id, open: false }]));
    // Still blurred: nothing more.
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(viewing()).toHaveLength(2);
    focus.mockRestore();
  });
});
