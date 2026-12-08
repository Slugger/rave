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

/**
 * The server did not look an address up now (busy, or the hour's lookups
 * are used up) and remembered nothing: shown as the letter, asked again on
 * a later view (after `retryMs`).
 */
export const LATER = Symbol("later");
export type SenderImageAnswer = string | null | typeof LATER;

type Fetcher = (emails: string[]) => Promise<Record<string, SenderImageAnswer>>;

/** The server's answer as the batcher passes it on: `later` addresses as LATER. */
export function senderImageAnswers(r: { avatars: Record<string, string | null>; later?: string[] }): Record<string, SenderImageAnswer> {
  const out: Record<string, SenderImageAnswer> = { ...r.avatars };
  for (const e of r.later ?? []) out[e] = LATER;
  return out;
}

/**
 * Collects the addresses rows ask for within a moment into one request
 * (at most `maxBatch`), with at most `maxConcurrent` requests at a time, so
 * scrolling a long list never floods the server and never waits on it.
 * An address no longer wanted before its request goes out can be dropped
 * (its loads resolve with undefined), so rows scrolled past are not asked for.
 */
export function createSenderImageBatcher(fetcher: Fetcher, { delayMs = 25, maxBatch = 25, maxConcurrent = 2 } = {}) {
  const waiting = new Map<string, ((v: SenderImageAnswer | undefined) => void)[]>();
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
    load(email: string): Promise<SenderImageAnswer | undefined> {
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
    /** Takes `email` out of the queue if its request has not gone out yet. */
    drop(email: string): void {
      const list = waiting.get(email);
      if (!list) return;
      waiting.delete(email);
      list.forEach((r) => r(undefined));
    },
  };
}

/** What the rows need to know to show sender images, the same for every row. */
export interface SenderImageConfig {
  sources: readonly SenderImageSource[];
  /** The server's sources are in use, the server has them (AVATARS_ENABLED) and this is not the demo. */
  askServer: boolean;
  account: string | null;
}

interface Entry {
  email: string;
  /** The image path, null for none, undefined while not known. */
  value: string | null | undefined;
  at: number;
  loading: boolean;
  deferred: boolean;
  listeners: Set<() => void>;
}

/**
 * The sender images found by the server, shared by every row: one entry per
 * account, sources and address, looked up when a row with the address is
 * shown (through the batcher) and kept `ttlMs` (then looked up again the next
 * time it is shown). An address the server answers LATER for shows the
 * letter and is asked again when shown after `retryMs`. Rows subscribe to their own address only, so an answer
 * redraws just the rows of that sender. While lookups are paused (a fast
 * scroll) the rows shown are only noted, and looked up when it settles if
 * they are still there.
 */
export function createSenderImageStore(
  batcher: Pick<ReturnType<typeof createSenderImageBatcher>, "load" | "drop">,
  { ttlMs = 6 * 3600_000, retryMs = 60_000, now = () => Date.now() } = {},
) {
  let config: SenderImageConfig = { sources: [...DEFAULT_SENDER_IMAGES], askServer: false, account: null };
  const configListeners = new Set<() => void>();
  const entries = new Map<string, Entry>();
  let paused = false;
  let created = 0;

  const prune = () => {
    const t = now();
    for (const [key, e] of entries) {
      if (e.listeners.size === 0 && !e.loading && t - e.at > ttlMs) entries.delete(key);
    }
  };

  const ensure = (e: Entry) => {
    if (e.loading || (e.value !== undefined && now() - e.at <= ttlMs)) return;
    if (paused) {
      e.deferred = true;
      return;
    }
    e.deferred = false;
    e.loading = true;
    void batcher.load(e.email).then((v) => {
      e.loading = false;
      if (v === undefined) {
        // Dropped from the queue; asked again if a row came back for it meanwhile.
        if (e.listeners.size > 0) ensure(e);
        return;
      }
      if (v === LATER) {
        // Looks expired `retryMs` from now.
        e.value = null;
        e.at = now() - ttlMs + retryMs;
      } else {
        e.value = v;
        e.at = now();
      }
      e.listeners.forEach((l) => l());
    });
  };

  return {
    /** The key of an address under the current settings ("" = not looked up). */
    keyFor(c: SenderImageConfig, email: string): string {
      return c.askServer && email ? `${c.account ?? ""}\n${senderImagesSetting(c.sources)}\n${email}` : "";
    },
    getConfig: () => config,
    setConfig(next: SenderImageConfig) {
      if (
        next.askServer === config.askServer &&
        next.account === config.account &&
        senderImagesSetting(next.sources) === senderImagesSetting(config.sources)
      ) {
        return;
      }
      config = next;
      configListeners.forEach((l) => l());
    },
    subscribeConfig(listener: () => void) {
      configListeners.add(listener);
      return () => {
        configListeners.delete(listener);
      };
    },
    /** The image path for `key`: null for none, undefined while not known. */
    read: (key: string): string | null | undefined => entries.get(key)?.value,
    subscribe(key: string, email: string, listener: () => void) {
      let e = entries.get(key);
      if (!e) {
        e = { email, value: undefined, at: 0, loading: false, deferred: false, listeners: new Set() };
        entries.set(key, e);
        if (++created % 500 === 0) prune();
      }
      const entry = e;
      entry.listeners.add(listener);
      ensure(entry);
      return () => {
        entry.listeners.delete(listener);
        if (entry.listeners.size > 0) return;
        entry.deferred = false;
        if (entry.loading) batcher.drop(entry.email);
      };
    },
    /** Pause new lookups (a fast scroll); resuming looks up the rows still shown. */
    setPaused(value: boolean) {
      if (paused === value) return;
      paused = value;
      if (paused) return;
      for (const e of entries.values()) {
        if (e.deferred && e.listeners.size > 0) ensure(e);
      }
    },
  };
}
