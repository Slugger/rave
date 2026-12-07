import { beforeEach, describe, expect, it } from "vitest";
import {
  FALLBACK_POLL_MS,
  INITIAL_LIVE_PROBE,
  dismissLiveNotice,
  fallbackPoll,
  liveNoticeDismissed,
  nextLiveProbe,
  type LiveEvent,
} from "../liveUpdates";

const run = (events: LiveEvent[]) => events.reduce(nextLiveProbe, INITIAL_LIVE_PROBE);
const close = (counts = true): LiveEvent => ({ type: "close", counts });

describe("live update detection", () => {
  it("fails after three counted failures before any open", () => {
    expect(run([close(), close()]).failing).toBe(false);
    expect(run([close(), close(), close()]).failing).toBe(true);
    expect(run([{ type: "openTimeout", counts: true }]).failing).toBe(true);
  });

  it("ignores failures that do not count (offline, hidden)", () => {
    expect(run([close(false), close(false), close(false), { type: "openTimeout", counts: false }]).failing).toBe(false);
  });

  it("never fails once a socket has opened, and an open clears it", () => {
    expect(run([{ type: "open" }, close(), close(), close(), { type: "openTimeout", counts: true }]).failing).toBe(false);
    expect(run([close(), close(), close(), { type: "open" }]).failing).toBe(false);
  });
});

describe("fallback polling", () => {
  it("polls only while the socket is not open", () => {
    expect(fallbackPoll("connected")).toBe(false);
    expect(fallbackPoll("connecting")).toBe(FALLBACK_POLL_MS);
    expect(fallbackPoll("disconnected", 30_000)).toBe(30_000);
    expect(FALLBACK_POLL_MS).toBe(60_000);
  });
});

describe("the notice", () => {
  beforeEach(() => localStorage.clear());

  it("stays dismissed", () => {
    expect(liveNoticeDismissed()).toBe(false);
    dismissLiveNotice();
    expect(liveNoticeDismissed()).toBe(true);
  });
});
