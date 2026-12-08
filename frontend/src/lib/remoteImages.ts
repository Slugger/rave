import type { RemoteImages } from "@/types/generated/RemoteImages";

/** How the reader treats one message's remote images. */
export interface RemoteImageView {
  /** Strip remote resources (other hosts) from the mail. */
  blockRemote: boolean;
  /** Strip the image proxy's URLs too: the images wait for "Show images". */
  blockProxied: boolean;
  /** The user's setting held them back (so "Always show images from this sender" helps). */
  heldBack: boolean;
}

/**
 * What the reader does with a message's remote images, from the server's
 * decision (Settings → Reading → Remote images), whether the user clicked
 * "Show images" for it, and whether the server has the image proxy.
 *
 * - Shown by themselves with the proxy: the proxied images load; anything
 *   still remote stays blocked (as before the setting).
 * - Shown by themselves without the proxy (an allowed sender): straight from
 *   the sender's server, the user's choice.
 * - Held back: everything waits for "Show images", which loads the images
 *   through the proxy when it is on.
 *
 * A server from before the setting sends no decision: then the proxy decides,
 * as it did.
 */
export function remoteImageView(decision: RemoteImages | null | undefined, shown: boolean, proxyOn: boolean): RemoteImageView {
  const load = decision ? decision === "load" : proxyOn;
  if (shown) return { blockRemote: false, blockProxied: false, heldBack: false };
  if (!load) return { blockRemote: true, blockProxied: true, heldBack: true };
  return { blockRemote: proxyOn, blockProxied: false, heldBack: false };
}

/**
 * An allow-list entry as the server stores it, or null when it is neither an
 * address nor a domain (`@example.com`, also written `example.com`). The
 * server checks again.
 */
export function normalizeSenderEntry(entry: string): string | null {
  const e = entry.trim().replace(/\.+$/, "").toLowerCase();
  if (!e || e.length > 254) return null;
  const at = e.lastIndexOf("@");
  const local = at >= 0 ? e.slice(0, at) : "";
  const domain = at >= 0 ? e.slice(at + 1) : e;
  if (/[\s<>()[\],;:"\\@]/u.test(local) || /\p{Cc}/u.test(local)) return null;
  const labels = domain.split(".");
  const labelOk = (l: string) => l.length > 0 && l.length <= 63 && !l.startsWith("-") && !l.endsWith("-") && /^[\p{L}\p{N}-]+$/u.test(l);
  if (labels.length < 2 || !labels.every(labelOk)) return null;
  return local ? `${local}@${domain}` : `@${domain}`;
}
