import { toast } from "sonner";
import { translate } from "@/lib/i18n/runtime";
import { isNativeApp, postToApp } from "@/lib/nativeBridge";
import { stripRemoteResources } from "@/lib/remoteResources";

export interface PrintableEmail {
  subject: string;
  html: string | null;
  text: string | null;
}

/** What the printed copy may load, as the reader shows the message. */
export interface PrintOptions {
  /** The user allowed this message's remote content; without it, remote resources are stripped. */
  allowRemote?: boolean;
  /**
   * The server's image proxy is on: it already points remote images at
   * /api/img on this origin, and anything still remote must not load directly.
   */
  imageProxy?: boolean;
}

/**
 * Largest `print` bridge message (the JSON string) the page sends to the
 * Android app; the app accepts a little more (see core/Bridge.kt).
 */
export const NATIVE_PRINT_MAX_CHARS = 5 * 1024 * 1024;

/**
 * Sandbox flags for the print iframe.
 *
 * The email HTML is untrusted. `allow-scripts` must never be added here:
 * without it, scripts, event handlers and javascript: URLs in the email
 * cannot run. `allow-same-origin` is needed so the parent can wait for the
 * iframe to load and call print(); `allow-modals` is needed for print().
 */
export const PRINT_IFRAME_SANDBOX = "allow-same-origin allow-modals";

const PRINT_SHELL_STYLE = `
  html, body { margin: 0; padding: 0; height: 100%; }
  iframe { display: block; width: 100%; height: 100vh; border: 0; }
`;

const PRINT_FRAME_STYLE = `
  html, body { margin: 0; padding: 0; }
  body {
    padding: 16px;
    background: #fff;
    color: #111;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto,
      Helvetica, Arial, sans-serif;
  }
  img { max-width: 100%; height: auto; }
  pre { white-space: pre-wrap; word-break: break-word; }
  @media print {
    body { padding: 0; }
  }
  @page { margin: 12mm; }
`;

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return char;
    }
  });
}

/**
 * Build the document rendered inside the print iframe.
 *
 * HTML email is intentionally kept as-is; the iframe sandbox (no
 * `allow-scripts`) is the security boundary that prevents execution. The
 * CSP below is a second layer. Plain-text fallback is escaped because it is
 * inserted into HTML.
 */
export function buildPrintFrameDocument(email: PrintableEmail, options: PrintOptions = {}): string {
  const allowRemote = options.allowRemote ?? false;
  const html = email.html?.trim() ? email.html : null;
  const body = html
    ? stripMetaRefresh(allowRemote ? html : stripRemoteResources(html).cleaned)
    : `<pre>${escapeHtml(email.text ?? "")}</pre>`;

  // Inline (cid:) images and proxied images are served by Rav itself
  // (/api/inline/..., /api/img/...). Other hosts only when the user allowed
  // remote content and the proxy is off, like the reader.
  const self = typeof window !== "undefined" ? window.location.origin : "";
  const remote = allowRemote && !options.imageProxy ? " https: http:" : "";
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${self} data: cid:${remote}; media-src data:;" />
<style>${PRINT_FRAME_STYLE}</style>
</head>
<body>${body}</body>
</html>`;
}

/**
 * Open a new window containing a sandboxed iframe and print it.
 *
 * Raw email HTML never reaches the outer document: the outer document only
 * gets a title (set as text) and a static style block. The email document is
 * loaded through `srcdoc` inside an iframe without `allow-scripts`.
 *
 * Returns false when the popup was blocked.
 */
export function openPrintWindow(email: PrintableEmail, options: PrintOptions = {}): boolean {
  const printWindow = window.open("", "_blank");
  if (!printWindow) return false;

  const doc = printWindow.document;
  doc.title = email.subject;

  const style = doc.createElement("style");
  style.textContent = PRINT_SHELL_STYLE;
  (doc.head ?? doc.documentElement).appendChild(style);

  const frame = doc.createElement("iframe");
  frame.setAttribute("sandbox", PRINT_IFRAME_SANDBOX);
  frame.setAttribute("title", translate("reader.renderer")("printable"));
  frame.srcdoc = buildPrintFrameDocument(email, options);
  frame.addEventListener(
    "load",
    () => {
      const frameWindow = frame.contentWindow;
      if (!frameWindow) return;
      frameWindow.focus();
      frameWindow.print();
    },
    { once: true },
  );

  (doc.body ?? doc.documentElement).appendChild(frame);
  printWindow.focus();
  return true;
}

const HIDDEN_FRAME_ID = "rave-print-frame";

/**
 * Print through a sandboxed iframe in this page, out of sight: phones (a popup
 * opens a stray tab there) and a blocked popup. The frame stays until the
 * next print, since removing it while the print dialog is up can cancel it.
 */
export function printInHiddenFrame(email: PrintableEmail, options: PrintOptions = {}): HTMLIFrameElement {
  document.getElementById(HIDDEN_FRAME_ID)?.remove();
  const frame = document.createElement("iframe");
  frame.id = HIDDEN_FRAME_ID;
  frame.setAttribute("sandbox", PRINT_IFRAME_SANDBOX);
  frame.setAttribute("title", translate("reader.renderer")("printable"));
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  // Laid out (display:none would print nothing) but invisible and off-screen.
  frame.style.cssText =
    "position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0;opacity:0;pointer-events:none;";
  frame.srcdoc = buildPrintFrameDocument(email, options);
  frame.addEventListener(
    "load",
    () => {
      const frameWindow = frame.contentWindow;
      if (!frameWindow) return;
      frameWindow.focus();
      frameWindow.print();
    },
    { once: true },
  );
  document.body.appendChild(frame);
  return frame;
}

/** Phones and tablets: no popup window, print in the page. */
function prefersInPagePrint(): boolean {
  try {
    return window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}

export type PrintRoute = "app" | "too-large" | "window" | "frame";

/**
 * Print a message. In the Android app (whose WebView has no window.print) the
 * same sandboxed document goes to the app, which prints it with Android's
 * print service; in a browser it is a popup (desktop) or a hidden iframe
 * (touch devices, or when the popup is blocked).
 */
export function printEmail(email: PrintableEmail, options: PrintOptions = {}): PrintRoute {
  if (isNativeApp()) {
    const message = { type: "print", title: email.subject, html: buildPrintFrameDocument(email, options) };
    if (JSON.stringify(message).length > NATIVE_PRINT_MAX_CHARS) {
      toast.error(translate("reader.toasts")("tooLargeToPrint"));
      return "too-large";
    }
    postToApp(message);
    return "app";
  }
  if (!prefersInPagePrint() && openPrintWindow(email, options)) return "window";
  printInHiddenFrame(email, options);
  return "frame";
}

function stripMetaRefresh(html: string): string {
  return html.replace(
    /<meta\b[^>]*\bhttp-equiv\s*=\s*["']?refresh["']?[^>]*>/gi,
    "<!-- blocked meta refresh -->",
  );
}
