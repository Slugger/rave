/** Chat search: the server's index of the user's chat messages (GET /api/chat/search). */
import { apiGet } from "@/lib/api";
import type { HighlightRange } from "@/lib/highlight";
import type { ChatAccount } from "@/types/chat";

/** One message that matches. Snippets are plain text from the chat: render as text only. */
export interface ChatSearchHit {
  account: ChatAccount;
  room: string;
  room_name: string | null;
  /** The bridge's network, or "matrix" (null on older servers: a plain Matrix room). */
  network: string | null;
  event_id: string;
  sender: string;
  sender_name: string | null;
  own: boolean;
  /** Milliseconds since the epoch. */
  ts: number;
  msgtype: string | null;
  snippet: string;
  /** `[start, end)` in UTF-16 code units over `snippet`, as mail search highlights. */
  snippet_highlights: HighlightRange[];
  sender_highlights?: HighlightRange[];
  /** The attached file's name, when the message has one. */
  filename: string | null;
  filename_highlights?: HighlightRange[];
  /** Text from the file around the match (the match is in the file), else null. */
  file_snippet: string | null;
  file_highlights?: HighlightRange[];
  /** Someone else deleted it; the user keeps such messages (Settings → Chat). */
  deleted?: "deleted" | "disappeared";
}

export interface ChatSearchResponse {
  hits: ChatSearchHit[];
  total: number;
  offset: number;
  limit: number;
  /** The query uses a mail-only operator (in:, has:, ...): no chat hits. */
  mail_only: boolean;
}

/** How far the server has indexed the chats' history. */
export interface ChatSearchStatus {
  rooms_total: number;
  rooms_done: number;
  /** History backfill, 0–100. */
  percent: number;
  messages: number;
  pending_decrypt: number;
  pending_files: number;
  /** Every room's history is indexed. */
  done: boolean;
}

export interface ChatSearchParams {
  q: string;
  account?: ChatAccount;
  room?: string;
  network?: string;
  sender?: string;
  after?: number;
  before?: number;
  order?: "recent" | "relevance";
}

/** Hits per page in the chat view. */
export const CHAT_SEARCH_PAGE = 20;
/** Shortest typed query that searches. */
export const CHAT_SEARCH_MIN_CHARS = 2;

/** The query string for a search; empty and undefined parameters are left out. */
export function chatSearchPath(params: ChatSearchParams, offset = 0, limit = CHAT_SEARCH_PAGE): string {
  const qs = new URLSearchParams();
  qs.set("q", params.q);
  for (const key of ["account", "room", "network", "sender", "after", "before", "order"] as const) {
    const v = params[key];
    if (v !== undefined && v !== null && v !== "") qs.set(key, String(v));
  }
  qs.set("offset", String(offset));
  qs.set("limit", String(limit));
  return `/chat/search?${qs.toString()}`;
}

export function fetchChatSearch(
  params: ChatSearchParams,
  offset = 0,
  limit = CHAT_SEARCH_PAGE,
  signal?: AbortSignal,
): Promise<ChatSearchResponse> {
  return apiGet<ChatSearchResponse>(chatSearchPath(params, offset, limit), signal);
}

export function fetchChatSearchStatus(signal?: AbortSignal): Promise<ChatSearchStatus> {
  return apiGet<ChatSearchStatus>("/chat/search/status", signal);
}

/** Whether a typed query is long enough to search. */
export function chatSearchReady(q: string): boolean {
  return q.trim().length >= CHAT_SEARCH_MIN_CHARS;
}
