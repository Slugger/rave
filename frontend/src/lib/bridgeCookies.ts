/**
 * A bridge's `cookies` login step without a webview: the user signs in to the
 * network in their own browser and pastes what DevTools copies (a request
 * "Copy as cURL", the request headers, or just the Cookie header), and this
 * picks out the fields the bridge asks for. Everything happens in the
 * browser; the values go to the bridge as the step's answer.
 */
import type { BridgeCookieField } from "@/types/chat";

/** What a paste holds: cookies by name, headers by lower-case name, body fields. */
export interface PastedRequest {
  cookies: Record<string, string>;
  headers: Record<string, string>;
  body: Record<string, string>;
  /** A JSON object pasted as is (`{"field": "value"}`). */
  json: Record<string, string>;
}

const EMPTY = (): PastedRequest => ({ cookies: {}, headers: {}, body: {}, json: {} });

/** Split a shell command into words, with bash quoting ('…', "…", $'…', \). */
export function shellWords(input: string): string[] {
  // Line continuations (bash \, PowerShell `) join lines.
  const s = input.replace(/[\\`]\r?\n/g, " ");
  const words: string[] = [];
  let cur = "";
  let has = false;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      if (has) words.push(cur);
      cur = "";
      has = false;
      i++;
    } else if (c === "'") {
      const end = s.indexOf("'", i + 1);
      cur += s.slice(i + 1, end < 0 ? s.length : end);
      has = true;
      i = end < 0 ? s.length : end + 1;
    } else if (c === "$" && s[i + 1] === "'") {
      // ANSI-C quoting: \' \\ \n \t \xHH \uHHHH.
      i += 2;
      while (i < s.length && s[i] !== "'") {
        if (s[i] === "\\" && i + 1 < s.length) {
          const n = s[i + 1];
          const hex = n === "x" ? s.slice(i + 2, i + 4) : n === "u" ? s.slice(i + 2, i + 6) : "";
          if (hex && /^[0-9a-fA-F]+$/.test(hex)) {
            cur += String.fromCharCode(parseInt(hex, 16));
            i += 2 + hex.length;
            continue;
          }
          cur += n === "n" ? "\n" : n === "t" ? "\t" : n === "r" ? "\r" : n;
          i += 2;
        } else {
          cur += s[i++];
        }
      }
      has = true;
      i++;
    } else if (c === '"') {
      i++;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === "\\" && i + 1 < s.length && /["\\$`]/.test(s[i + 1])) {
          cur += s[i + 1];
          i += 2;
        } else {
          cur += s[i++];
        }
      }
      has = true;
      i++;
    } else if (c === "\\" && i + 1 < s.length) {
      cur += s[i + 1];
      has = true;
      i += 2;
    } else {
      cur += c;
      has = true;
      i++;
    }
  }
  if (has) words.push(cur);
  return words;
}

function addCookies(into: Record<string, string>, header: string) {
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (name) into[name] = value;
  }
}

function addHeader(req: PastedRequest, line: string) {
  const colon = line.indexOf(":");
  if (colon <= 0) return;
  const name = line.slice(0, colon).trim().toLowerCase();
  const value = line.slice(colon + 1).trim();
  req.headers[name] = value;
  if (name === "cookie") addCookies(req.cookies, value);
}

/** Body fields from a form, multipart form or JSON body. */
function addBody(req: PastedRequest, body: string) {
  const text = body.trim();
  if (text.startsWith("{")) {
    try {
      const obj = JSON.parse(text) as Record<string, unknown>;
      for (const [k, v] of Object.entries(obj)) if (typeof v === "string" || typeof v === "number") req.body[k] = String(v);
      return;
    } catch {
      // Not JSON after all.
    }
  }
  const multipart = /name="([^"]+)"\r?\n\r?\n([^\r\n]*)/g;
  let m: RegExpExecArray | null;
  let found = false;
  while ((m = multipart.exec(text))) {
    req.body[m[1]] = m[2];
    found = true;
  }
  if (found) return;
  for (const pair of text.split("&")) {
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    try {
      req.body[decodeURIComponent(pair.slice(0, eq).replace(/\+/g, " "))] = decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, " "));
    } catch {
      req.body[pair.slice(0, eq)] = pair.slice(eq + 1);
    }
  }
}

/** Read what the user pasted: a JSON object, a cURL command, request headers, or a Cookie header. */
export function parsePastedRequest(input: string): PastedRequest {
  const req = EMPTY();
  const text = input.trim();
  if (!text) return req;

  if (text.startsWith("{")) {
    try {
      const obj = JSON.parse(text) as Record<string, unknown>;
      for (const [k, v] of Object.entries(obj)) if (typeof v === "string" || typeof v === "number") req.json[k] = String(v);
      return req;
    } catch {
      // Fall through: maybe something else that starts with a brace.
    }
  }

  if (/^curl(\.exe)?\s/i.test(text)) {
    // Chrome's "Copy as cURL (cmd)" escapes with ^ (^" for quotes): undo
    // that, and what is left reads like bash.
    const sh = /\^"/.test(text) ? text.replace(/\^\r?\n/g, " ").replace(/\^(.)/g, "$1") : text;
    const words = shellWords(sh);
    for (let i = 1; i < words.length; i++) {
      const w = words[i];
      const next = () => words[++i] ?? "";
      if (w === "-H" || w === "--header") addHeader(req, next());
      else if (w === "-b" || w === "--cookie") addCookies(req.cookies, next());
      else if (/^(-d|--data|--data-raw|--data-binary|--data-urlencode)$/.test(w)) addBody(req, next());
      else if (w.startsWith("--header=")) addHeader(req, w.slice(9));
    }
    return req;
  }

  // Request headers (one per line), or a bare Cookie header / cookie string.
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.some((l) => /^[A-Za-z0-9-]+:\s/.test(l))) {
    for (const l of lines) addHeader(req, l);
    return req;
  }
  addCookies(req.cookies, text.replace(/^cookie:\s*/i, ""));
  return req;
}

/** The value for one field, if the paste has it. */
export function fieldValue(field: BridgeCookieField, req: PastedRequest): string | undefined {
  if (req.json[field.id] !== undefined) return req.json[field.id];
  for (const src of field.sources ?? []) {
    let v: string | undefined;
    if (src.type === "cookie") v = req.cookies[src.name] ?? req.json[src.name];
    else if (src.type === "request_header") v = req.headers[src.name.toLowerCase()];
    else if (src.type === "request_body") v = req.body[src.name] ?? req.json[src.name];
    if (v) return v;
  }
  return undefined;
}

/** Whether a value fits the field's pattern (the bridge checks again). */
export function fieldValueOk(field: BridgeCookieField, value: string): boolean {
  if (!field.pattern) return true;
  try {
    return new RegExp(field.pattern).test(value);
  } catch {
    return true;
  }
}

/**
 * The value to send for a field: as given when it fits the field's pattern,
 * else URL-decoded when that fits (browsers show cookies such as Slack's `d`
 * encoded, `xoxd-…%2F…`, while the bridge wants `xoxd-…/…`).
 */
export function fieldValueFor(field: BridgeCookieField, value: string): string {
  if (!value || fieldValueOk(field, value)) return value;
  try {
    const decoded = decodeURIComponent(value);
    if (decoded !== value && fieldValueOk(field, decoded)) return decoded;
  } catch {
    // Not valid percent-encoding: keep it as given.
  }
  // A line such as "Workspace: xoxc-…" (Rave's console script with several
  // workspaces): the one token in it.
  const tokens = value.match(/xox[a-z]-[^\s"';,]+/g);
  if (tokens?.length === 1 && fieldValueOk(field, tokens[0])) return tokens[0];
  return value;
}

/** The fields' values from a paste: id → value for each one found. */
export function fieldsFromPaste(fields: BridgeCookieField[], input: string): Record<string, string> {
  const req = parsePastedRequest(input);
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = fieldValue(f, req);
    if (v) out[f.id] = v;
  }
  return out;
}

/**
 * What a cookies step submits: each field's value (typed, pasted or from the
 * app) normalised by fieldValueFor, or null while a required one is missing
 * or does not fit. The manual and the in-app path both send this.
 */
export function stepValues(fields: BridgeCookieField[], raw: (id: string) => string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = fieldValueFor(f, raw(f.id));
    if (v) out[f.id] = v;
    if (f.required && (!v || !fieldValueOk(f, v))) return null;
  }
  return out;
}

/** The name to show for a field: its cookie, header or body field name, else its id. */
export function fieldLabel(field: BridgeCookieField): string {
  const src = (field.sources ?? []).find((s) => s.type === "cookie" || s.type === "request_header" || s.type === "request_body");
  return src?.name ?? field.id;
}
