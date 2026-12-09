import { describe, expect, it } from "vitest";
import { networkName } from "../chat";

describe("networkName", () => {
  it("names a string id", () => {
    expect(networkName("whatsapp")).toBe("WhatsApp");
    expect(networkName(null)).toBe("Matrix");
  });
  it("tolerates whoami's network object", () => {
    expect(networkName({ network_id: "signal", displayname: "Signal" })).toBe("Signal");
    expect(networkName({})).toBe("Matrix");
  });
});
