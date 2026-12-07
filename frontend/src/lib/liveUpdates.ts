import type { WsStatus } from "@/hooks/useWebSocket";

/**
 * Whether live updates (the WebSocket) work at all here. A reverse proxy
 * without WebSocket upgrade makes every connection fail, and nothing on the
 * page said so: new mail only came with the slow fallback polling. The
 * socket counts as broken when it never opened since the page loaded and
 * either failed this many times in a row while the device was online and the
 * page visible, or one attempt hung without opening for
 * `LIVE_OPEN_TIMEOUT_MS`. Once it has opened, later drops (sleep, network
 * changes, a server restart) are transient and never count.
 */
export const LIVE_FAILED_ATTEMPTS = 3;
export const LIVE_OPEN_TIMEOUT_MS = 15_000;

/** Lists and folders are refetched this often while the socket is not open. */
export const FALLBACK_POLL_MS = 60_000;

export const LIVE_UPDATES_DOCS_URL = "https://github.com/henrikekblad/rave/blob/main/docs/reverse-proxy.md";

export interface LiveProbe {
  everOpened: boolean;
  failedAttempts: number;
  failing: boolean;
}

export const INITIAL_LIVE_PROBE: LiveProbe = { everOpened: false, failedAttempts: 0, failing: false };

export type LiveEvent =
  | { type: "open" }
  /** A connection attempt closed; `counts` when online and visible. */
  | { type: "close"; counts: boolean }
  /** An attempt still not open after LIVE_OPEN_TIMEOUT_MS; `counts` as above. */
  | { type: "openTimeout"; counts: boolean };

export function nextLiveProbe(probe: LiveProbe, event: LiveEvent): LiveProbe {
  switch (event.type) {
    case "open":
      return { everOpened: true, failedAttempts: 0, failing: false };
    case "close": {
      if (probe.everOpened || !event.counts) return probe;
      const failedAttempts = probe.failedAttempts + 1;
      return { ...probe, failedAttempts, failing: failedAttempts >= LIVE_FAILED_ATTEMPTS };
    }
    case "openTimeout":
      if (probe.everOpened || !event.counts) return probe;
      return { ...probe, failing: true };
  }
}

/** `refetchInterval` for data the WebSocket keeps fresh: poll only while it is not open. */
export function fallbackPoll(status: WsStatus, ms: number = FALLBACK_POLL_MS): number | false {
  return status === "connected" ? false : ms;
}

const DISMISSED_KEY = "rav-live-updates-notice-dismissed";

export function liveNoticeDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "true";
  } catch {
    return false;
  }
}

export function dismissLiveNotice(): void {
  try {
    localStorage.setItem(DISMISSED_KEY, "true");
  } catch {
    // Private mode: shown again next time.
  }
}
