import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChatAvatar, chatAvatarUrl } from "../ChatAvatar";
import { RoomList } from "../RoomList";
import { foldName, memberMatches } from "@/lib/chat";
import type { ChatRoom } from "@/types/chat";

const PATH = "/chat/avatar?account=main&mxc=mxc%3A%2F%2Fexample.com%2Fabc";

describe("ChatAvatar", () => {
  it("builds the thumbnail URL only from the server's avatar paths", () => {
    expect(chatAvatarUrl(PATH, 96)).toBe(`/api${PATH}&size=96`);
    expect(chatAvatarUrl(PATH, 48)).toBe(`/api${PATH}&size=48`);
    expect(chatAvatarUrl(null, 96)).toBeNull();
    expect(chatAvatarUrl("https://example.com/x.png", 96)).toBeNull();
  });

  it("shows the picture over the letter, lazily, and the letter alone when it fails", () => {
    render(<ChatAvatar avatar={PATH} name="Anna" seed="@anna:example.com" testId="av" />);
    const av = screen.getByTestId("av");
    expect(av.textContent).toBe("A");
    const img = within(av).getByTestId("chat-avatar-image") as HTMLImageElement;
    expect(img.getAttribute("loading")).toBe("lazy");
    fireEvent.error(img);
    expect(within(av).queryByTestId("chat-avatar-image")).toBeNull();
    expect(av.textContent).toBe("A");
  });

  it("is the letter without a picture", () => {
    render(<ChatAvatar avatar={null} name="Bo" seed="@bo:example.com" testId="av" />);
    expect(within(screen.getByTestId("av")).queryByRole("img")).toBeNull();
    expect(screen.getByTestId("av").textContent).toBe("B");
  });

  it("is used for the rooms in the chat list", () => {
    const room: ChatRoom = {
      id: "!a:example.com", name: "Anna", network: "whatsapp", is_group: false, direct: true,
      unread: 0, notifications: 0, ts: null, last: null, avatar: PATH,
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RoomList rooms={[room]} loading={false} error={false} activeId={null} onOpen={() => {}} />
      </QueryClientProvider>,
    );
    const img = within(screen.getByTestId("chat-room-avatar")).getByTestId("chat-avatar-image") as HTMLImageElement;
    expect(img.src).toContain(`${PATH}&size=96`);
  });
});

describe("member matching", () => {
  it("ignores case, accents, styled and look-alike letters, and matches the Matrix ID part", () => {
    expect(foldName("Ålbin")).toBe("albin");
    expect(foldName("ＡＬＢＩＮ")).toBe("albin");
    expect(foldName("ɹomes")).toBe("romes");
    const m = { user_id: "@slack_t1-u9:chat.example.com", name: "Ålbin Øst" };
    expect(memberMatches(m, "albin")).toBe(true);
    expect(memberMatches(m, "ost")).toBe(true);
    expect(memberMatches(m, "u9")).toBe(true);
    expect(memberMatches(m, "example")).toBe(false);
  });
});
