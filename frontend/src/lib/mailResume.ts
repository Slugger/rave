import type { QueryClient } from "@tanstack/react-query";
import { hashToView } from "@/lib/urlState";

/**
 * The page is usable again after a while away (the app came back from the
 * background, see the bridge's `resume`): useWebSocket reconnects and
 * refetches mail, as when the page comes back visible after a long absence.
 */
export const RESUME_EVENT = "rave:resume";

export function signalResume(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(RESUME_EVENT));
}

/**
 * A notification (app or service worker) opens a view: the mail it is about
 * may have arrived while the page was asleep, so the folder's lists and the
 * folder counts are refetched (going back from the message shows it).
 */
export function refreshOpenedView(queryClient: QueryClient, hash: string): void {
  const view = hashToView(hash);
  if (!view || view.viewMode !== "mail" || view.tagId !== null) return;
  void queryClient.invalidateQueries({ queryKey: ["messages", view.folder] });
  void queryClient.invalidateQueries({ queryKey: ["folders"] });
}
