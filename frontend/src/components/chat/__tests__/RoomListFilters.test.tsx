import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoomList } from "../RoomList";
import { CHAT_ON, callsTo, json, stubChatServer } from "@/test/chatServer";
import type { ChatRoom } from "@/types/chat";

const NOW = Date.now();
const room = (over: Partial<ChatRoom>): ChatRoom => ({
  id: "!x",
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
  room({ id: "!anna", name: "Anna", network: "whatsapp", unread: 1, logins: ["whatsapp:46700000001"] }),
  room({ id: "!work", name: "Work team", network: "whatsapp", is_group: true, direct: false, logins: ["whatsapp:46700000002"] }),
  room({ id: "!carl", name: "Carl", network: "signal", logins: ["signal:carl"] }),
];

const BRIDGES = {
  bridges: [
    {
      id: "whatsapp",
      name: "WhatsApp",
      network: "whatsapp",
      login_flows: [],
      active_login: null,
      logins: [
        { id: "a", name: "Private", state: "CONNECTED", mute_key: "whatsapp:46700000001" },
        { id: "b", name: "Work phone", state: "CONNECTED", mute_key: "whatsapp:46700000002" },
      ],
    },
    { id: "signal", name: "Signal", network: "signal", login_flows: [], active_login: null, logins: [{ id: "c", name: "Me", state: "CONNECTED", mute_key: "signal:carl" }] },
  ],
};

function setup(saved: { id: number; name: string; query: string }[] = []) {
  let list = [...saved];
  const fetchMock = stubChatServer({
    "GET /chat/state": () => json(200, CHAT_ON),
    "GET /chat/bridges": () => json(200, BRIDGES),
    "GET /search/saved?kind=chat": () => json(200, list),
    "POST /search/saved?kind=chat": (body) => {
      const b = body as { name?: string; query: string };
      list = [...list, { id: list.length + 10, name: b.name ?? b.query, query: b.query }];
      return json(200, list);
    },
    "PUT /search/saved/1?kind=chat": (body) => {
      const b = body as { name: string; query: string };
      list = list.map((f) => (f.id === 1 ? { ...f, ...b } : f));
      return json(200, list);
    },
    "DELETE /search/saved/1?kind=chat": () => {
      list = list.filter((f) => f.id !== 1);
      return json(200, list);
    },
  });
  function Harness() {
    const [query, setQuery] = useState("");
    return <RoomList rooms={ROOMS} loading={false} error={false} activeId={null} onOpen={vi.fn()} query={query} onQueryChange={setQuery} />;
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness />
    </QueryClientProvider>,
  );
  return fetchMock;
}

const names = () => screen.queryAllByTestId("chat-room-row").map((r) => r.querySelector("span.truncate")?.textContent);
const field = () => screen.getByRole("searchbox");
const chip = (name: RegExp) => within(screen.getByRole("group", { name: "Filters" })).getByRole("button", { name });

afterEach(() => vi.unstubAllGlobals());

describe("RoomList filters", () => {
  it("filters with operators typed in the field", async () => {
    setup();
    fireEvent.change(field(), { target: { value: "network:whatsapp is:unread" } });
    await waitFor(() => expect(names()).toEqual(["Anna"]));
    fireEvent.change(field(), { target: { value: "-network:whatsapp" } });
    await waitFor(() => expect(names()).toEqual(["Carl"]));
  });

  it("splits a network with several logins into a chip per login", async () => {
    setup();
    fireEvent.click(chip(/WhatsApp/));
    const logins = await screen.findAllByTestId("chat-login-filter");
    expect(logins.map((b) => b.textContent)).toEqual(["Private", "Work phone"]);
    fireEvent.click(logins[1]);
    await waitFor(() => expect(names()).toEqual(["Work team"]));
    // Again: back to the whole network.
    fireEvent.click(screen.getAllByTestId("chat-login-filter")[1]);
    await waitFor(() => expect(names()).toEqual(["Anna", "Work team"]));
    // Signal has one login: no row of its own.
    fireEvent.click(chip(/Signal/));
    await waitFor(() => expect(screen.queryByTestId("chat-login-filters")).toBeNull());
  });

  it("lists every filter in the help and puts one in the field on a click", async () => {
    setup();
    fireEvent.click(screen.getByTestId("chat-filter-help"));
    const tips = await screen.findByTestId("chat-filter-tips");
    expect(within(tips).getByText("network:")).toBeTruthy();
    expect(within(tips).getByText("account:")).toBeTruthy();
    // Without message search the search-only operators are left out.
    expect(within(tips).queryByText("from:")).toBeNull();
    fireEvent.click(within(tips).getByText("is:unread"));
    expect((field() as HTMLInputElement).value).toBe("is:unread");
    expect(screen.queryByTestId("chat-filter-tips")).toBeNull();
  });

  it("saves the chip and the typed filter as a saved filter, and runs it", async () => {
    const fetchMock = setup();
    fireEvent.click(chip(/Signal/));
    fireEvent.change(field(), { target: { value: "carl" } });
    fireEvent.click(await screen.findByTestId("chat-save-filter"));
    await waitFor(() => expect(callsTo(fetchMock, "POST", "/search/saved?kind=chat")).toHaveLength(1));
    expect(JSON.parse(String(callsTo(fetchMock, "POST", "/search/saved?kind=chat")[0][1]?.body))).toEqual({ query: "network:signal carl" });
    expect((await screen.findByTestId("chat-saved-filter")).textContent).toBe("network:signal carl");
    // Clear, then run it from its chip.
    fireEvent.click(chip(/Signal/));
    fireEvent.change(field(), { target: { value: "" } });
    await waitFor(() => expect(names()).toHaveLength(3));
    fireEvent.click(screen.getByTestId("chat-saved-filter"));
    expect((field() as HTMLInputElement).value).toBe("network:signal carl");
    await waitFor(() => expect(names()).toEqual(["Carl"]));
    expect(screen.getByTestId("chat-saved-filter").getAttribute("aria-pressed")).toBe("true");
  });

  it("renames and deletes a saved filter", async () => {
    const fetchMock = setup([{ id: 1, name: "Unread", query: "is:unread" }]);
    fireEvent.doubleClick(await screen.findByTestId("chat-saved-filter"));
    const editor = await screen.findByTestId("chat-saved-filter-editor");
    const [name, query] = within(editor).getAllByRole("textbox");
    fireEvent.change(name, { target: { value: "Unread groups" } });
    fireEvent.change(query, { target: { value: "is:unread is:group" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByTestId("chat-saved-filter").textContent).toBe("Unread groups"));
    expect(JSON.parse(String(callsTo(fetchMock, "PUT", "/search/saved/1?kind=chat")[0][1]?.body))).toEqual({
      name: "Unread groups",
      query: "is:unread is:group",
    });
    fireEvent.contextMenu(screen.getByTestId("chat-saved-filter"));
    fireEvent.click(within(await screen.findByTestId("chat-saved-filter-editor")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByTestId("chat-saved-filter")).toBeNull());
  });
});
