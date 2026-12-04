import type { QueryClient } from "@tanstack/react-query";
import { useUiStore } from "@/stores/useUiStore";

/**
 * Milliseconds to wait before an opened message is marked read, or null for
 * never (only the Mark as read action, or the U key, marks it then).
 *
 * `setting` is the account's mark_read_delay: 0 = when opened, 1-60 = after
 * that many seconds, -1 = never. "When opened" keeps a short dwell on
 * computers, so stepping through the list with j/k does not mark every
 * message passed on the way read; on phones a message is opened by tapping
 * it, so it is marked read at once.
 */
export function markReadDelayMs(setting: number, isMobile: boolean): number | null {
  if (setting < 0) return null;
  if (setting === 0) return isMobile ? 0 : 1500;
  return setting * 1000;
}

/**
 * Switch the list between conversations and one row per message. The cached
 * lists hold the other kind of rows, so they are dropped and the open ones
 * load again. Does nothing when the list already shows that kind.
 */
export function applyConversationView(queryClient: QueryClient, on: boolean): void {
  const { conversationView, setConversationView } = useUiStore.getState();
  if (conversationView === on) return;
  setConversationView(on);
  void queryClient.resetQueries({ queryKey: ["messages"] });
}
