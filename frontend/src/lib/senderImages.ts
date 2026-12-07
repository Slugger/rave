/**
 * Sender images: where they come from and how the list asks for them.
 *
 * Sources, first hit wins: the user's own contact photo (looked up here, in
 * the browser), then what the server finds (BIMI logo, Gravatar/Libravatar,
 * the domain's icon, in that order; backend crate::avatars), then the
 * coloured letter circle. The browser only ever loads images from this
 * server: `GET /api/avatars?emails=...` answers with paths under /api.
 */

export const SENDER_IMAGE_SOURCES = ["contacts", "bimi", "gravatar", "favicon"] as const;
export type SenderImageSource = (typeof SENDER_IMAGE_SOURCES)[number];
/** Contact photos and BIMI logos; Gravatar and site icons only when chosen. */
export const DEFAULT_SENDER_IMAGES: SenderImageSource[] = ["contacts", "bimi"];

/** The stored comma list as sources (unknown names dropped); unset = the default. */
export function parseSenderImages(raw: string | null | undefined): SenderImageSource[] {
  if (raw == null) return [...DEFAULT_SENDER_IMAGES];
  const parts = raw.split(",").map((p) => p.trim());
  return SENDER_IMAGE_SOURCES.filter((s) => parts.includes(s));
}

/** Sources as stored: canonical order, no repeats. */
export function senderImagesSetting(sources: readonly SenderImageSource[]): string {
  return SENDER_IMAGE_SOURCES.filter((s) => sources.includes(s)).join(",");
}

/** Whether the server is asked at all (any source it looks up). */
export function usesServerSources(sources: readonly SenderImageSource[]): boolean {
  return sources.some((s) => s !== "contacts");
}

/** The image to show: the contact photo first, then the server's find; undefined = the letter circle. */
export function pickSenderImage(
  sources: readonly SenderImageSource[],
  found: { contact?: string; server?: string | null },
): string | undefined {
  if (sources.includes("contacts") && found.contact) return found.contact;
  if (usesServerSources(sources) && found.server) return found.server;
  return undefined;
}

/** Whether the list shows sender circles in this layout (phones on, wider layouts off, unless chosen). */
export function showListAvatars(
  prefs: { list_avatars_phone?: boolean; list_avatars_wide?: boolean } | undefined,
  mobile: boolean,
): boolean {
  return mobile ? prefs?.list_avatars_phone !== false : prefs?.list_avatars_wide === true;
}

/** The address as looked up (trimmed, lower case), or "" when it is not one. */
export function senderImageKey(address: string | null | undefined): string {
  const a = (address ?? "").trim().toLowerCase();
  return /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(a) ? a : "";
}

type Fetcher = (emails: string[]) => Promise<Record<string, string | null>>;

/**
 * Collects the addresses rows ask for within a moment into one request
 * (at most `maxBatch`), with at most `maxConcurrent` requests at a time, so
 * scrolling a long list never floods the server and never waits on it.
 */
export function createSenderImageBatcher(fetcher: Fetcher, { delayMs = 25, maxBatch = 25, maxConcurrent = 2 } = {}) {
  const waiting = new Map<string, ((v: string | null) => void)[]>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = 0;

  const pump = () => {
    while (running < maxConcurrent && waiting.size > 0) {
      const batch = [...waiting.keys()].slice(0, maxBatch);
      const resolvers = batch.map((e) => {
        const r = waiting.get(e) ?? [];
        waiting.delete(e);
        return r;
      });
      running++;
      fetcher(batch)
        .then(
          (found) => batch.forEach((e, i) => resolvers[i].forEach((r) => r(found[e] ?? null))),
          () => batch.forEach((_, i) => resolvers[i].forEach((r) => r(null))),
        )
        .finally(() => {
          running--;
          pump();
        });
    }
  };

  return {
    load(email: string): Promise<string | null> {
      return new Promise((resolve) => {
        const list = waiting.get(email);
        if (list) list.push(resolve);
        else waiting.set(email, [resolve]);
        if (!timer) {
          timer = setTimeout(() => {
            timer = null;
            pump();
          }, delayMs);
        }
      });
    },
  };
}
