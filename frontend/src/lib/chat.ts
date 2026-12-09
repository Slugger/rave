/** Chat helpers: room order, the list's filters, network names. */
import type { ChatRoom } from "@/types/chat";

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

/** Newest activity first. */
export function sortRooms(rooms: ChatRoom[]): ChatRoom[] {
  return [...rooms].sort((a, b) => b.ts - a.ts);
}

/** "people" (one-to-one chats), "groups", or "net:<network>". */
export type ChatFilter = "people" | "groups" | `net:${string}`;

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
    return !q || fold(roomTitle(r)).includes(q);
  });
}
