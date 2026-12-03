/**
 * Flag changes this tab made itself. The server's sync later reports them back
 * as a FlagsChanged event for the folder; the caches already show the change,
 * so refetching the list and folders again for that echo is wasted work.
 */

/** How long after our own change a FlagsChanged for its folder counts as its echo. */
export const OWN_FLAG_ECHO_MS = 5_000;

const lastOwnChange = new Map<string, number>();

export function noteOwnFlagChange(folder: string, now: number = Date.now()): void {
  lastOwnChange.set(folder, now);
}

/** True if a FlagsChanged event for `folder` most likely reports our own change. */
export function isOwnFlagEcho(folder: string, now: number = Date.now()): boolean {
  const at = lastOwnChange.get(folder);
  if (at === undefined) return false;
  if (now - at > OWN_FLAG_ECHO_MS) {
    lastOwnChange.delete(folder);
    return false;
  }
  return true;
}
