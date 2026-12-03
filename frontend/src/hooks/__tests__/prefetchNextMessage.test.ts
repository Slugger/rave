import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

const { mockApiGet } = vi.hoisted(() => ({ mockApiGet: vi.fn() }));
vi.mock("@/lib/api", () => ({
  apiGet: mockApiGet,
  apiPost: vi.fn(),
  apiPatch: vi.fn(),
  apiDelete: vi.fn(),
}));

import { prefetchNextMessage } from "../useMessages";

describe("prefetchNextMessage", () => {
  it("loads the message after the given one in the list, once", async () => {
    mockApiGet.mockResolvedValue({ uid: 7 });
    const qc = new QueryClient();
    qc.setQueryData(["folders"], { folders: [{ name: "INBOX", id: "enc-inbox" }] });
    qc.setQueryData(["messages", "INBOX"], {
      pages: [{ messages: [{ uid: 9 }, { uid: 8 }] }, { messages: [{ uid: 7 }] }],
      pageParams: [0, 1],
    });

    prefetchNextMessage(qc, "INBOX", 8);
    await vi.waitFor(() => expect(qc.getQueryData(["message", "INBOX", 7])).toEqual({ uid: 7 }));
    expect(mockApiGet).toHaveBeenCalledWith("/messages/enc-inbox/7");

    prefetchNextMessage(qc, "INBOX", 8);
    prefetchNextMessage(qc, "INBOX", 7); // last in the list: nothing to load
    expect(mockApiGet).toHaveBeenCalledTimes(1);
  });
});
