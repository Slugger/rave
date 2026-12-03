import { describe, expect, it } from "vitest";
import { OWN_FLAG_ECHO_MS, isOwnFlagEcho, noteOwnFlagChange } from "@/lib/ownFlagChanges";

describe("ownFlagChanges", () => {
  it("treats a FlagsChanged for the folder shortly after our change as its echo", () => {
    noteOwnFlagChange("INBOX", 1_000);
    expect(isOwnFlagEcho("INBOX", 1_000 + OWN_FLAG_ECHO_MS - 1)).toBe(true);
    expect(isOwnFlagEcho("Archive", 1_001)).toBe(false);
  });

  it("forgets the change after the echo window", () => {
    noteOwnFlagChange("Sent", 1_000);
    expect(isOwnFlagEcho("Sent", 1_000 + OWN_FLAG_ECHO_MS + 1)).toBe(false);
    expect(isOwnFlagEcho("Sent", 1_002)).toBe(false);
  });
});
