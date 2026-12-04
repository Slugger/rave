import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { UnsubscribeButton, unsubscribeMethod } from "../ReadingPane/UnsubscribeButton";
import type { MessageDetail } from "@/types/message";

function message(overrides: Partial<MessageDetail>): MessageDetail {
  return {
    uid: 1,
    folder_id: "x",
    folder_name: "INBOX",
    subject: "News",
    from_address: "news@example.com",
    from_name: "Example News",
    to_addresses: [],
    cc_addresses: [],
    date: "",
    flags: [],
    has_attachments: false,
    html: null,
    text: "hi",
    raw_headers: "",
    unsubscribe: null,
    attachments: [],
    thread: [],
    email_theme: null,
    pgp_status: null,
    ...overrides,
  } as MessageDetail;
}

function renderButton(m: MessageDetail) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <UnsubscribeButton message={m} />
    </QueryClientProvider>,
  );
}

describe("UnsubscribeButton", () => {
  const oneClick = { one_click: true, http: "https://e.example/u", mailto: null };

  it("picks the method from the parsed header", () => {
    expect(unsubscribeMethod(message({ unsubscribe: oneClick }))).toBe("one_click");
    expect(unsubscribeMethod(message({ unsubscribe: { one_click: false, http: "https://e.example/u", mailto: "mailto:l@e.example" } }))).toBe("mailto");
    expect(unsubscribeMethod(message({ unsubscribe: { one_click: false, http: "https://e.example/u", mailto: null } }))).toBe("link");
    expect(unsubscribeMethod(message({ unsubscribe: null }))).toBeNull();
  });

  it("is shown for list mail in the inbox", () => {
    renderButton(message({ unsubscribe: oneClick }));
    expect(screen.getByRole("button", { name: "Unsubscribe" })).toBeTruthy();
  });

  it("is hidden without a List-Unsubscribe header", () => {
    renderButton(message({}));
    expect(screen.queryByRole("button", { name: "Unsubscribe" })).toBeNull();
  });

  it("is hidden in Junk and Trash", () => {
    for (const folder_name of ["Junk", "INBOX.Spam", "[Gmail]/Trash"]) {
      const { unmount } = renderButton(message({ unsubscribe: oneClick, folder_name }));
      expect(screen.queryByRole("button", { name: "Unsubscribe" })).toBeNull();
      unmount();
    }
  });
});
