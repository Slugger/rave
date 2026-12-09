import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RoomList } from "../RoomList";
import type { ChatRoom } from "@/types/chat";

const NOW = Date.now();
const room = (over: Partial<ChatRoom>): ChatRoom => ({
  id: "!x:chat.example.com",
  name: "X",
  network: null,
  is_group: false,
  direct: true,
  unread: 0,
  notifications: 0,
  ts: NOW,
  last: null,
  avatar: null,
  ...over,
});

const ROOMS: ChatRoom[] = [
  room({ id: "!bob", name: "Bob", network: "whatsapp", unread: 2, last: { sender: "bob", sender_name: "Bob", body: "See you at eight", own: false } }),
  room({ id: "!carol", name: "Carol", network: "signal", last: { sender: "alice", sender_name: "Alice", body: "Thanks!", own: true } }),
  room({ id: "!family", name: "Family", network: "whatsapp", is_group: true, direct: false, last: { sender: "dave", sender_name: "Dave", body: "Dinner?", own: false } }),
  room({ id: "!devs", name: "Developers", network: null, is_group: true, direct: false }),
];

const names = () => screen.getAllByTestId("chat-room-row").map((r) => r.querySelector("span.truncate")?.textContent);

function renderList(onOpen = vi.fn()) {
  render(<RoomList rooms={ROOMS} loading={false} error={false} activeId={null} onOpen={onOpen} />);
  return onOpen;
}

describe("RoomList", () => {
  it("lists every chat with network badge, preview and unread count", () => {
    renderList();
    expect(names()).toEqual(["Bob", "Carol", "Family", "Developers"]);
    const [bob, carol, family] = screen.getAllByTestId("chat-room-row");
    expect(within(bob).getByTestId("network-badge").textContent).toBe("WhatsApp");
    expect(within(bob).getByText("See you at eight")).toBeTruthy();
    expect(within(bob).getByText("2")).toBeTruthy();
    expect(within(carol).getByText("You: Thanks!")).toBeTruthy();
    expect(within(family).getByText("Dave: Dinner?")).toBeTruthy();
  });

  it("has People, Groups, then one filter per network present", () => {
    renderList();
    const filters = within(screen.getByRole("group", { name: "Filters" })).getAllByRole("button").map((b) => b.textContent);
    expect(filters).toEqual(["People", "Groups", "Signal", "WhatsApp", "Matrix"]);
  });

  it("filters by People, Groups and network; a second click shows all again", () => {
    renderList();
    const people = screen.getByRole("button", { name: "People" });
    fireEvent.click(people);
    expect(people.getAttribute("aria-pressed")).toBe("true");
    expect(names()).toEqual(["Bob", "Carol"]);

    fireEvent.click(screen.getByRole("button", { name: "Groups" }));
    expect(names()).toEqual(["Family", "Developers"]);

    fireEvent.click(screen.getByRole("button", { name: "WhatsApp" }));
    expect(names()).toEqual(["Bob", "Family"]);

    fireEvent.click(screen.getByRole("button", { name: "Matrix" }));
    expect(names()).toEqual(["Developers"]);

    fireEvent.click(screen.getByRole("button", { name: "Matrix" }));
    expect(names()).toHaveLength(4);
  });

  it("filters by name and opens a chat", () => {
    const onOpen = renderList();
    fireEvent.change(screen.getByLabelText("Filter by name"), { target: { value: "car" } });
    expect(names()).toEqual(["Carol"]);
    fireEvent.click(screen.getByTestId("chat-room-row"));
    expect(onOpen).toHaveBeenCalledWith("!carol");
    fireEvent.change(screen.getByLabelText("Filter by name"), { target: { value: "nobody" } });
    expect(screen.getByText("No chats match")).toBeTruthy();
  });
});
