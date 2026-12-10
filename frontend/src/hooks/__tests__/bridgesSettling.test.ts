import { describe, expect, it } from "vitest";

import { bridgesSettling } from "@/hooks/useChat";
import type { ChatBridgesResponse } from "@/types/chat";

const with_ = (state: string): ChatBridgesResponse => ({
  user_id: "@alex:chat.example.com",
  bridges: [{ id: "slack", name: "Slack", network: "slack", login_flows: null, active_login: null, logins: [{ id: "T1-U1", name: "Example", state }] }],
});

describe("bridgesSettling", () => {
  it("asks again while a login connects or reads history, not once it settled", () => {
    expect(bridgesSettling(with_("CONNECTING"))).toBe(true);
    expect(bridgesSettling(with_("backfilling"))).toBe(true);
    expect(bridgesSettling(with_("CONNECTED"))).toBe(false);
    expect(bridgesSettling(with_("BAD_CREDENTIALS"))).toBe(false);
    expect(bridgesSettling(undefined)).toBe(false);
  });
});
