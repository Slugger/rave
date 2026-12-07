"use client";

import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useServerCapability } from "@/hooks/usePgp";
import { useAuthStore } from "@/stores/useAuthStore";
import {
  createSenderImageBatcher,
  parseSenderImages,
  pickSenderImage,
  senderImageKey,
  senderImagesSetting,
  usesServerSources,
} from "@/lib/senderImages";

const API_BASE = (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/api";

/** An /api path for an `<img>`: it sends no headers, so the account goes in the query. */
function imageUrl(path: string): string {
  const account = useAuthStore.getState().activeAccountId;
  const sep = path.includes("?") ? "&" : "?";
  return `${API_BASE}${path}${account ? `${sep}account_id=${encodeURIComponent(account)}` : ""}`;
}

const batcher = createSenderImageBatcher((emails) =>
  apiGet<{ avatars: Record<string, string | null> }>(`/avatars?emails=${encodeURIComponent(emails.join(","))}`).then(
    (r) => r.avatars,
  ),
);

/**
 * The contact photo of `address`, when the user's contacts have one.
 *
 * Contacts on this branch have no photos yet. The contact photos of PR #4
 * (`GET /api/contacts/photos`, hooks/useContactPhotos.ts) plug in here:
 * `return useSenderPhoto(address);`. It is looked up in the browser, never
 * asked of other servers, so it is also what the demo shows.
 */
export function useContactPhotoUrl(address: string | undefined): string | undefined {
  void address;
  return undefined;
}

/**
 * The image for a sender, or undefined for the letter circle. Lazy: asked
 * for when a row with the address is drawn, a few addresses per request,
 * and kept for the session (the server keeps them for 30 days).
 */
export function useSenderImage(address: string | undefined): string | undefined {
  const { data: prefs } = useDisplayPreferences();
  const sources = parseSenderImages(prefs?.sender_images);
  const serverOn = useServerCapability("avatars", false);
  const demo = useServerCapability("demo", false);
  const account = useAuthStore((s) => s.activeAccountId);
  const email = senderImageKey(address);
  const contact = useContactPhotoUrl(sources.includes("contacts") && email ? email : undefined);
  const askServer = serverOn && !demo && !!email && !contact && usesServerSources(sources);
  const { data: server } = useQuery({
    queryKey: ["sender-image", account, senderImagesSetting(sources), email],
    queryFn: () => batcher.load(email),
    enabled: askServer,
    staleTime: 6 * 3600_000,
    gcTime: 6 * 3600_000,
  });
  const path = askServer ? server : null;
  return pickSenderImage(sources, { contact, server: path ? imageUrl(path) : null });
}
