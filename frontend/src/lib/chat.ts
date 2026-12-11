/** Chat helpers: room order, the list's filters, network names, layout. */
import type { ChatMember, ChatRoom, ChatShown } from "@/types/chat";

/** The network key of a room: its bridge's network, or "matrix" for a plain Matrix room. */
export function roomNetwork(room: Pick<ChatRoom, "network">): string {
  return room.network || "matrix";
}

/** Network names are product names: the same in every language. */
const NETWORK_NAMES: Record<string, string> = {
  matrix: "Matrix",
  whatsapp: "WhatsApp",
  signal: "Signal",
  telegram: "Telegram",
  gmessages: "Google Messages",
  meta: "Messenger",
  facebook: "Messenger",
  instagram: "Instagram",
  discord: "Discord",
  slack: "Slack",
  bluesky: "Bluesky",
  linkedin: "LinkedIn",
  twitter: "X",
  googlechat: "Google Chat",
};

export function networkName(network: unknown): string {
  // A string id; tolerate an object from an older server ({network_id, displayname}).
  const raw =
    typeof network === "string"
      ? network
      : network && typeof network === "object"
        ? String((network as { network_id?: unknown }).network_id ?? (network as { displayname?: unknown }).displayname ?? "")
        : "";
  const key = (raw || "matrix").toLowerCase();
  return NETWORK_NAMES[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}

/**
 * Where a room sorts: its last message, but a room muted in Rave stays where
 * it was when it was muted (new messages do not move it up).
 */
function sortTime(r: ChatRoom): number {
  const ts = r.ts ?? 0;
  return r.notify === "off" && r.muted_since ? Math.min(ts, r.muted_since) : ts;
}

/** Newest last message first (a muted room by when it was muted); rooms without one at the end. */
export function sortRooms(rooms: ChatRoom[]): ChatRoom[] {
  return [...rooms].sort((a, b) => sortTime(b) - sortTime(a));
}

/** "people" (one-to-one chats), "groups", or "net:<network>". */
/** A chip over the chat list: People, Groups, a network, or one login of a network with several (`login:whatsapp:4670…`). */
export type ChatFilter = "people" | "groups" | `net:${string}` | `login:${string}`;

/** The networks the rooms come from, in a stable order (Matrix last). */
export function roomNetworks(rooms: ChatRoom[]): string[] {
  const set = new Set(rooms.map(roomNetwork));
  return [...set].sort((a, b) => (a === "matrix" ? 1 : b === "matrix" ? -1 : networkName(a).localeCompare(networkName(b))));
}

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

export function roomTitle(room: ChatRoom): string {
  return room.name || room.id;
}

/** The rooms a filter and a typed name keep. */
export function filterRooms(rooms: ChatRoom[], filter: ChatFilter | null, query: string): ChatRoom[] {
  const q = fold(query.trim());
  return rooms.filter((r) => {
    if (filter === "people" && r.is_group) return false;
    if (filter === "groups" && !r.is_group) return false;
    if (filter?.startsWith("net:") && roomNetwork(r) !== filter.slice(4)) return false;
    if (filter?.startsWith("login:") && !(r.logins ?? []).some((l) => l.toLowerCase() === filter.slice(6))) return false;
    return !q || fold(roomTitle(r)).includes(q);
  });
}

/** How a chat's messages are laid out. */
export type ChatLayout = "bubbles" | "compact";
/** Settings → Chat → Message layout ("auto": per network). */
export type ChatLayoutPref = "auto" | ChatLayout;
/** Settings → Chat → Keep media: days in the server's media cache after last opened, or always. */
export type ChatMediaRetention = "30" | "90" | "365" | "forever";

/** Phone-style networks: bubbles by default; the others (Slack, Matrix, ...) compact. */
const BUBBLE_NETWORKS = new Set(["whatsapp", "signal", "gmessages", "sms", "telegram", "meta", "facebook", "instagram"]);

export function chatLayoutFor(pref: string | null | undefined, network: string | null): ChatLayout {
  if (pref === "bubbles" || pref === "compact") return pref;
  return BUBBLE_NETWORKS.has(roomNetwork({ network })) ? "bubbles" : "compact";
}

/** What a message shows instead of (or before) its text, as a translation key in "chat". */
export type ShownLabel =
  | {
      key:
        | "unreadable"
        | "unsupported"
        | "photo"
        | "video"
        | "audio"
        | "file"
        | "sticker"
        | "poll"
        | "call"
        | "callVoice"
        | "callVideo"
        | "callMissed"
        | "callMissedVideo"
        | "deleted"
        | "waitingMessage"
        | "unsupportedInApp"
        | "viewOnce"
        | "contact";
    }
  | { key: "fileNamed"; name: string }
  | { key: "contactNamed"; name: string }
  | { key: "pollNamed"; question: string };

/**
 * The label for a message that is not plain text (null: show `body`). Only
 * "utd" kinds are unreadable; without `kind` (an older server) a missing body is.
 */
export function shownLabel(m: ChatShown): ShownLabel | null {
  const kind = m.kind ?? (m.body === null ? "utd" : "message");
  if (kind === "utd" || kind.startsWith("utd:")) return { key: "unreadable" };
  switch (kind) {
    case "message":
    case "edit":
      return null;
    case "media":
      switch (m.msgtype) {
        case "m.image":
          return { key: "photo" };
        case "m.video":
          return { key: "video" };
        case "m.audio":
          return { key: "audio" };
        default:
          if (m.contact) {
            const name = (m.filename ?? "").replace(/\.vcf$/i, "").trim();
            return name ? { key: "contactNamed", name } : { key: "contact" };
          }
          return m.filename ? { key: "fileNamed", name: m.filename } : { key: "file" };
      }
    case "sticker":
      return { key: "sticker" };
    case "poll":
      return m.body ? { key: "pollNamed", question: m.body } : { key: "poll" };
    case "call":
      if (m.call_missed) return m.call_type === "video" ? { key: "callMissedVideo" } : { key: "callMissed" };
      return m.call_type === "voice" ? { key: "callVoice" } : m.call_type === "video" ? { key: "callVideo" } : { key: "call" };
    case "system":
      // The bridge's own text says what happened.
      return m.body ? null : { key: "unsupported" };
    case "waiting":
      return { key: "waitingMessage" };
    case "unsupported":
      return { key: "unsupportedInApp" };
    case "view_once":
      return { key: "viewOnce" };
    case "redacted":
      return { key: "deleted" };
    default:
      return { key: "unsupported" };
  }
}

/** Look-alike letters people use in nicknames ("upside-down" text), as the plain letter. */
const LOOKALIKES: Record<string, string> = {
  ɐ: "a", ɑ: "a", ɔ: "c", ǝ: "e", ə: "e", ɛ: "e", ɟ: "f", ƃ: "g", ɡ: "g", ɥ: "h", ı: "i", ɾ: "j", ʞ: "k",
  ɯ: "m", ɹ: "r", ʇ: "t", ʌ: "v", ʍ: "w", ʎ: "y", ø: "o", ł: "l", đ: "d", ß: "ss",
};

/**
 * Text folded for matching: compatibility forms (full-width, ligatures, styled letters) made plain,
 * lower case, accents dropped, common look-alike letters as the letter they look like.
 */
export const foldName = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[\u0080-\uffff]/g, (c) => LOOKALIKES[c] ?? c);

/** Whether a member matches a folded @-query: their name or their Matrix ID's local part. */
export function memberMatches(m: ChatMember, q: string): boolean {
  if (!q) return true;
  const local = m.user_id.replace(/^@/, "").split(":")[0];
  return foldName(m.name).includes(q) || foldName(local).includes(q);
}

/** The members to offer: the server's search first (big rooms), then the loaded ones, each once. */
export function mentionMatches(loaded: ChatMember[], searched: ChatMember[], q: string, max = 8): ChatMember[] {
  const seen = new Set<string>();
  const out: ChatMember[] = [];
  for (const m of [...searched, ...loaded]) {
    if (seen.has(m.user_id) || !memberMatches(m, q)) continue;
    seen.add(m.user_id);
    out.push(m);
    if (out.length >= max) break;
  }
  return out;
}
