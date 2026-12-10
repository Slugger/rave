/** Chat (Matrix and the networks bridged into it): what /api/chat/* returns. */

export interface ChatState {
  /** null: chat is not set up on this server. */
  mode: "internal" | "external" | null;
  server_name: string | null;
  connected: boolean;
  user_id: string | null;
  bridges_available: boolean;
}

/**
 * What a message shows as (the server decides): "message" (`body` the
 * text), "media" (`msgtype` m.image/m.file/m.video/m.audio, `filename`, `body`
 * the caption or null), "sticker", "poll" (`body` the question), "call",
 * "redacted", "utd" / "utd:<reason>" (could not be decrypted: the only kind
 * that means so), "other". Older servers leave it out.
 */
export interface ChatShown {
  kind?: string | null;
  body: string | null;
  msgtype?: string | null;
  filename?: string | null;
}

/** A room's newest message with something to show. */
export interface ChatLast extends ChatShown {
  sender: string;
  sender_name: string | null;
  /** Matrix HTML (formatted_body) or null; shown sanitized (lib/sanitize). */
  formatted?: string | null;
  own: boolean;
}

export interface ChatRoom {
  id: string;
  name: string | null;
  /** "whatsapp", "signal", ...; null for a plain Matrix room. */
  network: string | null;
  is_group: boolean;
  direct: boolean;
  unread: number;
  notifications: number;
  /** Last activity, ms. */
  ts: number;
  last: ChatLast | null;
  avatar: string | null;
  /** The bridge's `com.beeper.room_features` (what the network takes), or null. */
  features?: RoomFeatures | null;
}

/** Per message type (`m.image`, `m.file`, ...): which file types and how large. */
export interface RoomFileFeatures {
  /** Type (or `image/*`, `*\/*`) → support level: -2 rejected, -1 dropped, 0 unsupported, 1 partly, 2 fully. */
  mime_types?: Record<string, number>;
  /** Bytes. */
  max_size?: number;
  caption?: number;
}

/** What a bridged network supports in a room (mautrix bridgev2), as far as Rave reads it. */
export interface RoomFeatures {
  file?: Record<string, RoomFileFeatures>;
  [key: string]: unknown;
}

/** A media message's file (the server never sends the key of an encrypted one). */
export interface ChatMedia {
  /** m.image, m.video, m.audio, m.file or m.sticker. */
  msgtype: string;
  mimetype: string | null;
  size: number | null;
  width: number | null;
  height: number | null;
  /** Milliseconds. */
  duration: number | null;
  mxc: string;
  encrypted: boolean;
  /** A thumbnail can be had (`?thumbnail=1`), with its size if known; null: none. */
  thumbnail: { mimetype: string | null; width: number | null; height: number | null } | null;
}

export interface ChatRoomsResponse {
  rooms: ChatRoom[];
  invites: unknown[];
}

export interface ChatMessage extends ChatShown {
  event_id: string;
  sender: string;
  sender_name: string | null;
  own: boolean;
  ts: number;
  /** Matrix HTML (formatted_body) or null; shown sanitized, else `body`. */
  formatted?: string | null;
  kind: string;
  msgtype: string | null;
  /** For media and stickers: the file (GET /chat/rooms/{room}/media/{event_id}). */
  media?: ChatMedia | null;
}

export interface ChatTimeline {
  messages: ChatMessage[];
  utd: number;
  prev_available: boolean;
}

export interface BridgeLoginFlow {
  id: string;
  name: string;
  description: string;
}

export interface BridgeLogin {
  id: string;
  name: string;
  state: string;
}

export interface BridgeInputField {
  /** username, password, phone_number, email, 2fa_code, token, url, domain, select, captcha_code. */
  type: string;
  id: string;
  name: string;
  description?: string;
  pattern?: string;
  default_value?: string;
  optional?: boolean;
  /** For `select`: the choices. */
  options?: string[];
}

/** An image (a captcha, say) shown with a `user_input` step. */
export interface BridgeInputAttachment {
  type?: string;
  filename?: string;
  /** Base64. */
  content?: string;
  info?: { mimetype?: string; w?: number; h?: number };
}

/** Where a `cookies` step's field comes from in a signed-in browser. */
export interface BridgeCookieSource {
  type: "cookie" | "local_storage" | "request_header" | "request_body" | "special" | string;
  name: string;
  request_url_regex?: string;
  cookie_domain?: string;
}

export interface BridgeCookieField {
  id: string;
  required?: boolean;
  sources?: BridgeCookieSource[];
  pattern?: string;
}

export interface BridgeCookiesParams {
  /** Where to sign in. */
  url?: string;
  user_agent?: string;
  fields?: BridgeCookieField[];
}

/** A step of a mautrix bridgev2 login (provisioning API), as the bridge sent it. */
export type BridgeStep =
  | {
      type: "display_and_wait";
      step_id?: string;
      instructions?: string;
      display_and_wait: { type: "qr" | "code" | "emoji" | "nothing"; data?: string; image_url?: string };
    }
  | {
      type: "user_input";
      step_id?: string;
      instructions?: string;
      user_input: { fields: BridgeInputField[]; attachments?: BridgeInputAttachment[] | null };
    }
  | { type: "cookies"; step_id?: string; instructions?: string; cookies?: BridgeCookiesParams }
  | { type: "complete"; step_id?: string; instructions?: string }
  | { type: "error"; errcode?: string; error?: string };

export interface BridgeLoginFinished {
  result: "complete" | "error" | "cancelled";
  step: BridgeStep | null;
  at?: number;
}

/** A login in progress (its last step), or how it ended. */
export interface BridgeLoginStatus {
  login_id: string;
  step?: BridgeStep;
  finished?: BridgeLoginFinished;
}

export interface ChatBridge {
  id: string;
  name: string;
  network: string | null;
  login_flows: BridgeLoginFlow[] | null;
  logins: BridgeLogin[] | null;
  active_login: { login_id: string; step: BridgeStep } | null;
  /** The bridge could not be asked (not set up, down). */
  error?: string;
}

export interface ChatBridgesResponse {
  user_id: string;
  bridges: ChatBridge[];
}

/** Chat events on the realtime WebSocket (`{type, data}` like the mail events). */
export type ChatWsEvent =
  | {
      type: "ChatMessage";
      data: {
        room: string;
        room_name: string | null;
        sender: string;
        sender_name?: string | null;
        own?: boolean;
        network?: string | null;
        body: string;
        formatted?: string | null;
        msgtype?: string | null;
        /** "message", "media", "edit" (changes an earlier message) or "other". */
        kind?: string;
        filename?: string | null;
        event_id: string;
        ts: number;
      };
    }
  | { type: "ChatRoomUpdate"; data: { room: ChatRoom } }
  | { type: "ChatBridgeLogin"; data: { bridge: string; login_id: string; step: BridgeStep } };
