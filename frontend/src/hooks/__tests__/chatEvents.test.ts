import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { applyChatEvent, CHAT_ROOMS_KEY } from "@/hooks/useChat";
import { useUiStore } from "@/stores/useUiStore";
import type { ChatRoom, ChatRoomsResponse, ChatWsEvent } from "@/types/chat";

const ROOM: ChatRoom = {
  id: "!bob:chat.example.com",
  name: "Bob",
  network: "whatsapp",
  is_group: false,
  direct: true,
  unread: 0,
  notifications: 0,
  ts: 1000,
  last: { sender: "@bob:chat.example.com", sender_name: "Bob", kind: "message", body: "hi", own: false },
  avatar: null,
};

const message = (over: Partial<Extract<ChatWsEvent, { type: "ChatMessage" }>["data"]>): ChatWsEvent => ({
  type: "ChatMessage",
  data: { room: ROOM.id, room_name: "Bob", sender: "@bob:chat.example.com", sender_name: "Bob", own: false, body: "x", event_id: "$x", ts: 2000, ...over },
});

function client() {
  const qc = new QueryClient();
  qc.setQueryData<ChatRoomsResponse>(CHAT_ROOMS_KEY, { rooms: [ROOM], invites: [] });
  return qc;
}
const lastOf = (qc: QueryClient) => qc.getQueryData<ChatRoomsResponse>(CHAT_ROOMS_KEY)!.rooms[0].last;

describe("applyChatEvent ChatMessage", () => {
  it("keeps a media message's kind and file name, without the file name as caption", () => {
    const qc = client();
    applyChatEvent(qc, message({ kind: "media", msgtype: "m.image", filename: "IMG_1.jpg", body: "IMG_1.jpg" }));
    expect(lastOf(qc)).toMatchObject({ kind: "media", msgtype: "m.image", filename: "IMG_1.jpg", body: null });
  });

  it("leaves the last message alone for an edit", () => {
    const qc = client();
    applyChatEvent(qc, message({ kind: "edit", body: "* hello" }));
    expect(lastOf(qc)).toEqual(ROOM.last);
  });
});

describe("applyChatEvent ChatRoomGone", () => {
  it("takes the room off the list", () => {
    const qc = client();
    applyChatEvent(qc, { type: "ChatRoomGone", data: { room: "!other:chat.example.com" } });
    expect(qc.getQueryData<ChatRoomsResponse>(CHAT_ROOMS_KEY)!.rooms).toHaveLength(1);
    useUiStore.setState({ chatRoomId: ROOM.id });
    applyChatEvent(qc, { type: "ChatRoomGone", data: { room: ROOM.id } });
    expect(qc.getQueryData<ChatRoomsResponse>(CHAT_ROOMS_KEY)!.rooms).toHaveLength(0);
    expect(useUiStore.getState().chatRoomId).toBeNull();
  });
});
