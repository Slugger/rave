"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { apiGet } from "@/lib/api";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useServerCapability } from "@/hooks/usePgp";
import { useAuthStore } from "@/stores/useAuthStore";
import { photoFor, useContactPhotos } from "@/hooks/useContactPhotos";
import {
  createSenderImageBatcher,
  createSenderImageStore,
  parseSenderImages,
  pickSenderImage,
  senderImageAnswers,
  senderImageKey,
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
  apiGet<{ avatars: Record<string, string | null>; later?: string[] }>(
    `/avatars?emails=${encodeURIComponent(emails.join(","))}`,
  ).then(senderImageAnswers),
);

/**
 * Shared by every circle on the page, outside React Query: the settings are
 * filled in once (useSenderImageSettings in PreferencesLoader) and each row
 * subscribes to its own address. A query observer per address plus the
 * preference and health observers on every row made each row mounting a
 * handful of query cache events, and the cache grew by a query per sender,
 * which every cache-wide scan (useIsFetching on each folder) walked: fast
 * scrolling left the list empty while the main thread caught up.
 */
const store = createSenderImageStore(batcher);

const noSubscription = () => () => {};

/** Contact photos by address, kept outside React Query like the rest (filled once per page). */
type Photos = Parameters<typeof photoFor>[0];
let contactPhotos: Photos = undefined;
const photoListeners = new Set<() => void>();
function setContactPhotos(next: Photos): void {
  if (next === contactPhotos) return;
  contactPhotos = next;
  photoListeners.forEach((l) => l());
}
function subscribePhotos(listener: () => void): () => void {
  photoListeners.add(listener);
  return () => photoListeners.delete(listener);
}
const readPhotos = () => contactPhotos;

/**
 * Keeps the sender image settings (sources, whether the server is asked, the
 * account) up to date for every circle. Mounted once, in PreferencesLoader.
 */
export function useSenderImageSettings(): void {
  const { data: prefs } = useDisplayPreferences();
  const serverOn = useServerCapability("avatars", false);
  const demo = useServerCapability("demo", false);
  const account = useAuthStore((s) => s.activeAccountId);
  const raw = prefs?.sender_images;
  const { data: photos } = useContactPhotos();
  useEffect(() => setContactPhotos(photos), [photos]);
  useEffect(() => {
    const sources = parseSenderImages(raw);
    store.setConfig({ sources, askServer: serverOn && !demo && usesServerSources(sources), account });
  }, [raw, serverOn, demo, account]);
}

/**
 * Hold back new lookups (while the list scrolls fast); when released, the
 * rows still shown are looked up.
 */
export function setSenderImageLookupsPaused(paused: boolean): void {
  store.setPaused(paused);
}

/**
 * The contact photo of `address`, when the user's contacts have one. Looked up
 * in the browser, never asked of other servers, so it is also what the demo
 * shows.
 */
export function useContactPhotoUrl(address: string | undefined): string | undefined {
  const photos = useSyncExternalStore(subscribePhotos, readPhotos, readPhotos);
  return photoFor(photos, address);
}

/**
 * The image for a sender, or undefined for the letter circle. Lazy: asked
 * for when a row with the address is drawn, a few addresses per request,
 * and kept for 6 hours in the page (the server keeps them for 30 days).
 */
export function useSenderImage(address: string | undefined): string | undefined {
  const config = useSyncExternalStore(store.subscribeConfig, store.getConfig, store.getConfig);
  const email = senderImageKey(address);
  const contact = useContactPhotoUrl(config.sources.includes("contacts") && email ? email : undefined);
  const key = contact ? "" : store.keyFor(config, email);
  const subscribe = useCallback(
    (listener: () => void) => (key ? store.subscribe(key, email, listener) : noSubscription()),
    [key, email],
  );
  const read = () => (key ? store.read(key) : null);
  const path = useSyncExternalStore(subscribe, read, read);
  return pickSenderImage(config.sources, { contact, server: path ? imageUrl(path) : null });
}
